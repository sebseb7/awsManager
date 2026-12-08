use crate::aws_client::{build_sdk_config, format_aws_err};
use aws_sdk_s3::error::ProvideErrorMetadata;
use aws_sdk_s3::primitives::ByteStream;
use aws_sdk_s3::types::{
    BucketLocationConstraint, CorsConfiguration, CorsRule, CreateBucketConfiguration,
};
use aws_sdk_s3::Client;
use aws_types::SdkConfig;
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketDto {
    pub name: String,
    pub creation_date: String,
    pub cors_enabled: Option<bool>,
    pub cors_summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketCorsDto {
    pub bucket_name: String,
    pub cors_enabled: bool,
    pub cors_summary: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct S3ObjectDto {
    pub key: String,
    pub display_name: String,
    pub is_folder: bool,
    pub size: Option<i64>,
    pub last_modified: String,
}

pub fn validate_bucket_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Bucket name is required.".to_string());
    }
    if trimmed.len() < 3 || trimmed.len() > 63 {
        return Err("Bucket name must be between 3 and 63 characters.".to_string());
    }
    let bytes = trimmed.as_bytes();
    let first = bytes[0] as char;
    let last = bytes[bytes.len() - 1] as char;
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return Err("Bucket name must start with a lowercase letter or number.".to_string());
    }
    if !last.is_ascii_lowercase() && !last.is_ascii_digit() {
        return Err("Bucket name must end with a lowercase letter or number.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
    {
        return Err(
            "Bucket name must use lowercase letters, numbers, dots, or hyphens.".to_string(),
        );
    }
    if trimmed.contains("..") {
        return Err("Bucket name cannot contain consecutive periods.".to_string());
    }
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())) {
        return Err("Bucket name cannot be formatted as an IP address.".to_string());
    }
    Ok(trimmed.to_string())
}

pub async fn get_bucket_region(profile: &str, bucket_name: &str) -> Result<String, String> {
    let base_config = build_sdk_config(profile, None).await?;
    let fallback_region = base_config
        .region()
        .map(|r| r.as_ref().to_string())
        .unwrap_or_else(|| "us-east-1".to_string());
    let base_client = Client::new(&base_config);

    if let Ok(loc) = base_client
        .get_bucket_location()
        .bucket(bucket_name)
        .send()
        .await
    {
        let region_str = match loc.location_constraint() {
            Some(c) if !c.as_str().is_empty() => {
                if c.as_str() == "EU" {
                    "eu-west-1".to_string()
                } else {
                    c.as_str().to_string()
                }
            }
            _ => "us-east-1".to_string(),
        };
        return Ok(region_str);
    }

    Ok(fallback_region)
}

pub fn build_default_browser_cors_configuration() -> Result<CorsConfiguration, String> {
    let rule = CorsRule::builder()
        .allowed_origins("*")
        .allowed_methods("GET")
        .expose_headers("x-amz-bucket-region")
        .build()
        .map_err(|e| format!("Failed to build CORS rule: {}", e))?;

    CorsConfiguration::builder()
        .cors_rules(rule)
        .build()
        .map_err(|e| format!("Failed to build CORS configuration: {}", e))
}

pub fn format_cors_rules_summary(rules: &[CorsRule]) -> String {
    let Some(first) = rules.first() else {
        return String::new();
    };
    let methods = first.allowed_methods().join(", ");
    let origins = match first.allowed_origins() {
        [] => "-".to_string(),
        [only] => only.clone(),
        [first_origin, rest @ ..] => format!("{} (+{})", first_origin, rest.len()),
    };
    let base = if methods.is_empty() {
        origins
    } else {
        format!("{} · {}", methods, origins)
    };
    if rules.len() > 1 {
        format!("{} (+{} rules)", base, rules.len() - 1)
    } else {
        base
    }
}

pub fn is_no_such_cors_error(code: Option<&str>, message: Option<&str>) -> bool {
    if let Some(c) = code {
        if c.eq_ignore_ascii_case("NoSuchCORSConfiguration") {
            return true;
        }
    }
    if let Some(m) = message {
        if m.contains("NoSuchCORSConfiguration")
            || m.to_ascii_lowercase()
                .contains("cors configuration does not exist")
        {
            return true;
        }
    }
    false
}

async fn client_for_bucket_with_base(
    profile: &str,
    bucket_name: &str,
    base_config: &SdkConfig,
    base_client: &Client,
) -> Result<Client, String> {
    let base_region = base_config
        .region()
        .map(|r| r.as_ref().to_string())
        .unwrap_or_else(|| "us-east-1".to_string());

    if let Ok(loc) = base_client
        .get_bucket_location()
        .bucket(bucket_name)
        .send()
        .await
    {
        let region_str = match loc.location_constraint() {
            Some(c) if !c.as_str().is_empty() => {
                if c.as_str() == "EU" {
                    "eu-west-1".to_string()
                } else {
                    c.as_str().to_string()
                }
            }
            _ => "us-east-1".to_string(),
        };
        if region_str == base_region {
            return Ok(base_client.clone());
        }
        let regional_config = build_sdk_config(profile, Some(&region_str)).await?;
        return Ok(Client::new(&regional_config));
    }

    Ok(base_client.clone())
}

pub async fn client_for_bucket(profile: &str, bucket_name: &str) -> Result<Client, String> {
    let base_config = build_sdk_config(profile, None).await?;
    let base_client = Client::new(&base_config);
    client_for_bucket_with_base(profile, bucket_name, &base_config, &base_client).await
}

async fn fetch_bucket_cors_status(
    profile: &str,
    bucket_name: &str,
    base_config: &SdkConfig,
    base_client: &Client,
) -> (Option<bool>, String) {
    let client = match client_for_bucket_with_base(profile, bucket_name, base_config, base_client)
        .await
    {
        Ok(c) => c,
        Err(_) => return (None, String::new()),
    };

    match client.get_bucket_cors().bucket(bucket_name).send().await {
        Ok(resp) => {
            let rules = resp.cors_rules();
            if rules.is_empty() {
                (Some(false), String::new())
            } else {
                (Some(true), format_cors_rules_summary(rules))
            }
        }
        Err(err) => {
            if is_no_such_cors_error(err.code(), err.message()) {
                (Some(false), String::new())
            } else {
                (None, String::new())
            }
        }
    }
}

pub async fn list_buckets(profile: &str) -> Result<Vec<BucketDto>, String> {
    let config = Arc::new(build_sdk_config(profile, None).await?);
    let client = Client::new(&config);

    let resp = client
        .list_buckets()
        .send()
        .await
        .map_err(|e| format!("Failed to load S3 buckets: {}", format_aws_err(&e)))?;

    let mut buckets: Vec<BucketDto> = resp
        .buckets()
        .iter()
        .map(|b| BucketDto {
            name: b.name().unwrap_or_default().to_string(),
            creation_date: b
                .creation_date()
                .map(|d| d.to_string())
                .unwrap_or_else(|| "-".to_string()),
            cors_enabled: None,
            cors_summary: String::new(),
        })
        .collect();

    buckets.sort_by(|a, b| a.name.cmp(&b.name));

    let semaphore = Arc::new(Semaphore::new(8));
    let mut join_set = JoinSet::new();
    for (idx, bucket) in buckets.iter().enumerate() {
        let permit_sem = Arc::clone(&semaphore);
        let cfg = Arc::clone(&config);
        let base_client = client.clone();
        let prof = profile.to_string();
        let name = bucket.name.clone();
        join_set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await;
            let (cors_enabled, cors_summary) =
                fetch_bucket_cors_status(&prof, &name, &cfg, &base_client).await;
            (idx, cors_enabled, cors_summary)
        });
    }

    while let Some(res) = join_set.join_next().await {
        if let Ok((idx, cors_enabled, cors_summary)) = res {
            if let Some(slot) = buckets.get_mut(idx) {
                slot.cors_enabled = cors_enabled;
                slot.cors_summary = cors_summary;
            }
        }
    }

    Ok(buckets)
}

pub async fn set_bucket_cors(
    profile: &str,
    bucket_name: &str,
    enabled: bool,
) -> Result<BucketCorsDto, String> {
    let client = client_for_bucket(profile, bucket_name).await?;

    if enabled {
        let cors_cfg = build_default_browser_cors_configuration()?;
        let summary = format_cors_rules_summary(cors_cfg.cors_rules());
        client
            .put_bucket_cors()
            .bucket(bucket_name)
            .cors_configuration(cors_cfg)
            .send()
            .await
            .map_err(|e| format!("Failed to enable CORS on bucket \"{}\": {}", bucket_name, format_aws_err(&e)))?;

        Ok(BucketCorsDto {
            bucket_name: bucket_name.to_string(),
            cors_enabled: true,
            cors_summary: summary,
            message: format!(
                "Enabled browser read-only CORS (GET · * · ExposeHeaders: x-amz-bucket-region) on \"{}\".",
                bucket_name
            ),
        })
    } else {
        client
            .delete_bucket_cors()
            .bucket(bucket_name)
            .send()
            .await
            .map_err(|e| format!("Failed to disable CORS on bucket \"{}\": {}", bucket_name, format_aws_err(&e)))?;

        Ok(BucketCorsDto {
            bucket_name: bucket_name.to_string(),
            cors_enabled: false,
            cors_summary: String::new(),
            message: format!("Disabled CORS on bucket \"{}\".", bucket_name),
        })
    }
}

pub async fn create_bucket(
    profile: &str,
    bucket_name: &str,
    region: Option<&str>,
) -> Result<String, String> {
    let valid_name = validate_bucket_name(bucket_name)?;
    let config = build_sdk_config(profile, region).await?;
    let resolved_region = config
        .region()
        .map(|r| r.as_ref().to_string())
        .unwrap_or_else(|| "us-east-1".to_string());
    let client = Client::new(&config);

    let mut req = client.create_bucket().bucket(&valid_name);
    if resolved_region != "us-east-1" {
        let cfg = CreateBucketConfiguration::builder()
            .location_constraint(BucketLocationConstraint::from(resolved_region.as_str()))
            .build();
        req = req.create_bucket_configuration(cfg);
    }

    req.send()
        .await
        .map_err(|e| format!("Failed to create bucket: {}", format_aws_err(&e)))?;

    Ok(valid_name)
}

pub async fn delete_bucket(profile: &str, bucket_name: &str) -> Result<(), String> {
    let client = client_for_bucket(profile, bucket_name).await?;
    client
        .delete_bucket()
        .bucket(bucket_name)
        .send()
        .await
        .map_err(|e| format!("Failed to delete bucket: {}", format_aws_err(&e)))?;
    Ok(())
}

pub async fn list_bucket_objects(
    profile: &str,
    bucket_name: &str,
    prefix: &str,
) -> Result<Vec<S3ObjectDto>, String> {
    let client = client_for_bucket(profile, bucket_name).await?;

    let resp = client
        .list_objects_v2()
        .bucket(bucket_name)
        .prefix(prefix)
        .delimiter("/")
        .max_keys(500)
        .send()
        .await
        .map_err(|e| format!("Failed to load objects: {}", format_aws_err(&e)))?;

    let mut items = Vec::new();

    for cp in resp.common_prefixes() {
        if let Some(p) = cp.prefix() {
            let display = p.strip_prefix(prefix).unwrap_or(p).to_string();
            items.push(S3ObjectDto {
                key: p.to_string(),
                display_name: display,
                is_folder: true,
                size: None,
                last_modified: "-".to_string(),
            });
        }
    }

    for obj in resp.contents() {
        if let Some(k) = obj.key() {
            if k == prefix {
                continue;
            }
            let display = k.strip_prefix(prefix).unwrap_or(k).to_string();
            items.push(S3ObjectDto {
                key: k.to_string(),
                display_name: display,
                is_folder: false,
                size: obj.size(),
                last_modified: obj
                    .last_modified()
                    .map(|d| d.to_string())
                    .unwrap_or_else(|| "-".to_string()),
            });
        }
    }

    Ok(items)
}

pub async fn upload_object(
    profile: &str,
    bucket_name: &str,
    local_path: &str,
    key: &str,
) -> Result<String, String> {
    let path = Path::new(local_path);
    if !path.exists() || !path.is_file() {
        return Err(format!("File not found: {}", local_path));
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid local file name.".to_string())?;

    let trimmed_key = key.trim();
    let final_key = if trimmed_key.is_empty() {
        file_name.to_string()
    } else if trimmed_key.ends_with('/') {
        format!("{}{}", trimmed_key, file_name)
    } else {
        trimmed_key.to_string()
    };

    let body = ByteStream::from_path(path)
        .await
        .map_err(|e| format!("Failed to read local file: {}", e))?;

    let client = client_for_bucket(profile, bucket_name).await?;
    client
        .put_object()
        .bucket(bucket_name)
        .key(&final_key)
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Failed to upload object: {}", format_aws_err(&e)))?;

    Ok(final_key)
}

pub async fn download_object(
    profile: &str,
    bucket_name: &str,
    key: &str,
    destination_path: &str,
) -> Result<String, String> {
    let dest = Path::new(destination_path);
    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("Failed to create destination directory: {}", e))?;
        }
    }

    let client = client_for_bucket(profile, bucket_name).await?;
    let mut resp = client
        .get_object()
        .bucket(bucket_name)
        .key(key)
        .send()
        .await
        .map_err(|e| format!("Failed to download object: {}", format_aws_err(&e)))?;

    let mut file = fs::File::create(dest)
        .await
        .map_err(|e| format!("Failed to create destination file: {}", e))?;

    while let Some(bytes) = resp
        .body
        .try_next()
        .await
        .map_err(|e| format!("Failed reading S3 stream: {}", e))?
    {
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("Failed writing local file: {}", e))?;
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed flushing local file: {}", e))?;

    Ok(destination_path.to_string())
}

pub async fn delete_object(profile: &str, bucket_name: &str, key: &str) -> Result<(), String> {
    let client = client_for_bucket(profile, bucket_name).await?;
    client
        .delete_object()
        .bucket(bucket_name)
        .key(key)
        .send()
        .await
        .map_err(|e| format!("Failed to delete object: {}", format_aws_err(&e)))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        build_default_browser_cors_configuration, format_cors_rules_summary, is_no_such_cors_error,
    };
    use aws_sdk_s3::types::CorsRule;

    #[test]
    fn builds_minimal_browser_readonly_cors_configuration() {
        let cfg = build_default_browser_cors_configuration().expect("valid CORS config");
        let rules = cfg.cors_rules();
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].allowed_origins(), &["*".to_string()]);
        assert_eq!(rules[0].allowed_methods(), &["GET".to_string()]);
        assert_eq!(
            rules[0].expose_headers(),
            &["x-amz-bucket-region".to_string()]
        );
        assert_eq!(format_cors_rules_summary(rules), "GET · *");
    }

    #[test]
    fn formats_multi_rule_and_multi_origin_cors_summary() {
        let rule1 = CorsRule::builder()
            .allowed_origins("https://app.example.com")
            .allowed_origins("https://staging.example.com")
            .allowed_methods("GET")
            .allowed_methods("HEAD")
            .build()
            .unwrap();
        let rule2 = CorsRule::builder()
            .allowed_origins("*")
            .allowed_methods("PUT")
            .build()
            .unwrap();
        assert_eq!(
            format_cors_rules_summary(&[rule1, rule2]),
            "GET, HEAD · https://app.example.com (+1) (+1 rules)"
        );
        assert_eq!(format_cors_rules_summary(&[]), "");
    }

    #[test]
    fn detects_no_such_cors_configuration_errors() {
        assert!(is_no_such_cors_error(Some("NoSuchCORSConfiguration"), None));
        assert!(is_no_such_cors_error(
            None,
            Some("The CORS configuration does not exist")
        ));
        assert!(!is_no_such_cors_error(
            Some("AccessDenied"),
            Some("Access Denied")
        ));
    }
}
