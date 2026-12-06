use crate::aws_client::{build_sdk_config, format_aws_err};
use crate::s3::client_for_bucket;
use aws_sdk_s3::error::ProvideErrorMetadata as S3ProvideErrorMetadata;
use aws_sdk_ses::types::{ReceiptAction, ReceiptRule, S3Action, TlsPolicy};
use aws_sdk_ses::Client as SesClient;
use aws_sdk_sts::Client as StsClient;
use aws_types::SdkConfig;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SesS3ActionDto {
    pub bucket_name: String,
    pub object_key_prefix: String,
    pub kms_key_arn: String,
    pub iam_role_arn: String,
    pub topic_arn: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SesReceiptRuleDto {
    pub name: String,
    pub enabled: bool,
    pub tls_policy: String,
    pub scan_enabled: bool,
    pub recipients: Vec<String>,
    pub s3_action: Option<SesS3ActionDto>,
    pub other_action_types: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SesReceiptRuleSetSummaryDto {
    pub name: String,
    pub created_timestamp: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SesReceiptRuleSetDetailDto {
    pub name: String,
    pub created_timestamp: String,
    pub is_active: bool,
    pub rules: Vec<SesReceiptRuleDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SesReceiptRuleInput {
    pub name: String,
    pub enabled: bool,
    pub tls_policy: Option<String>,
    pub scan_enabled: bool,
    pub recipients: Vec<String>,
    pub bucket_name: String,
    pub object_key_prefix: Option<String>,
    pub encrypt_message: Option<bool>,
    pub kms_key_arn: Option<String>,
    pub iam_role_arn: Option<String>,
    pub topic_arn: Option<String>,
    pub after_rule_name: Option<String>,
    pub ensure_bucket_policy: Option<bool>,
}

pub fn validate_ses_name(name: &str, label: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(format!("{} is required.", label));
    }
    if trimmed.len() > 64 {
        return Err(format!("{} must be 64 characters or fewer.", label));
    }
    let bytes = trimmed.as_bytes();
    let first = bytes[0] as char;
    let last = bytes[bytes.len() - 1] as char;
    if !first.is_ascii_alphanumeric() || !last.is_ascii_alphanumeric() {
        return Err(format!(
            "{} must start and end with an ASCII letter or digit (a-z, A-Z, 0-9).",
            label
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err(format!(
            "{} may only contain ASCII letters, digits, hyphens (-), underscores (_), and periods (.).",
            label
        ));
    }
    Ok(trimmed.to_string())
}

async fn resolve_account_id(config: &SdkConfig) -> Option<String> {
    let sts = StsClient::new(config);
    sts.get_caller_identity()
        .send()
        .await
        .ok()
        .and_then(|resp| resp.account().map(|s| s.to_string()))
}

fn statement_grants_ses_put(stmt: &Value, resource_arn: &str) -> bool {
    let Some(obj) = stmt.as_object() else {
        return false;
    };
    let effect_allow = obj
        .get("Effect")
        .and_then(|v| v.as_str())
        .map(|s| s.eq_ignore_ascii_case("Allow"))
        .unwrap_or(false);
    if !effect_allow {
        return false;
    }

    let has_ses_principal = match obj.get("Principal") {
        Some(Value::String(s)) => s == "*" || s == "ses.amazonaws.com",
        Some(Value::Object(map)) => match map.get("Service") {
            Some(Value::String(s)) => s == "ses.amazonaws.com",
            Some(Value::Array(arr)) => arr
                .iter()
                .any(|v| v.as_str() == Some("ses.amazonaws.com")),
            _ => false,
        },
        _ => false,
    };
    if !has_ses_principal {
        return false;
    }

    let has_put_action = match obj.get("Action") {
        Some(Value::String(s)) => {
            s.eq_ignore_ascii_case("s3:PutObject")
                || s.eq_ignore_ascii_case("s3:*")
                || s == "*"
        }
        Some(Value::Array(arr)) => arr.iter().any(|v| {
            v.as_str()
                .map(|s| {
                    s.eq_ignore_ascii_case("s3:PutObject")
                        || s.eq_ignore_ascii_case("s3:*")
                        || s == "*"
                })
                .unwrap_or(false)
        }),
        _ => false,
    };
    if !has_put_action {
        return false;
    }

    match obj.get("Resource") {
        Some(Value::String(s)) => s == resource_arn || s == "*",
        Some(Value::Array(arr)) => arr
            .iter()
            .any(|v| v.as_str().map(|s| s == resource_arn || s == "*").unwrap_or(false)),
        _ => false,
    }
}

pub fn merge_ses_bucket_policy(
    existing_policy_json: Option<&str>,
    bucket_name: &str,
    account_id: Option<&str>,
) -> Result<(String, bool), String> {
    let trimmed_bucket = bucket_name.trim();
    if trimmed_bucket.is_empty() {
        return Err("S3 bucket name is required.".to_string());
    }
    let resource_arn = format!("arn:aws:s3:::{}/*", trimmed_bucket);

    let mut policy: Value = match existing_policy_json.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => serde_json::from_str(raw)
            .map_err(|e| format!("Failed to parse existing S3 bucket policy JSON: {}", e))?,
        None => json!({
            "Version": "2012-10-17",
            "Statement": []
        }),
    };

    let obj = policy
        .as_object_mut()
        .ok_or_else(|| "Existing S3 bucket policy is not a JSON object.".to_string())?;
    if !obj.contains_key("Version") {
        obj.insert("Version".to_string(), json!("2012-10-17"));
    }

    let statements = match obj.get("Statement") {
        Some(Value::Array(arr)) => arr.clone(),
        Some(single @ Value::Object(_)) => vec![single.clone()],
        None => Vec::new(),
        Some(_) => {
            return Err("Existing S3 bucket policy Statement field has an unexpected type.".to_string())
        }
    };

    if statements
        .iter()
        .any(|stmt| statement_grants_ses_put(stmt, &resource_arn))
    {
        let existing_str = existing_policy_json
            .map(|s| s.to_string())
            .unwrap_or_else(|| serde_json::to_string_pretty(&policy).unwrap_or_default());
        return Ok((existing_str, false));
    }

    let mut new_stmt = json!({
        "Sid": "AllowSESPuts",
        "Effect": "Allow",
        "Principal": {
            "Service": "ses.amazonaws.com"
        },
        "Action": "s3:PutObject",
        "Resource": resource_arn
    });

    if let Some(acct) = account_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(stmt_obj) = new_stmt.as_object_mut() {
            stmt_obj.insert(
                "Condition".to_string(),
                json!({
                    "StringEquals": {
                        "AWS:SourceAccount": acct
                    }
                }),
            );
        }
    }

    let mut updated_statements = statements;
    updated_statements.push(new_stmt);
    obj.insert("Statement".to_string(), Value::Array(updated_statements));

    let serialized = serde_json::to_string_pretty(&policy)
        .map_err(|e| format!("Failed to serialize S3 bucket policy: {}", e))?;
    Ok((serialized, true))
}

pub async fn ensure_ses_s3_bucket_policy(profile: &str, bucket_name: &str) -> Result<String, String> {
    let trimmed_bucket = bucket_name.trim();
    if trimmed_bucket.is_empty() {
        return Err("S3 bucket name is required.".to_string());
    }

    let base_config = build_sdk_config(profile, None).await?;
    let account_id = resolve_account_id(&base_config).await;
    let s3_client = client_for_bucket(profile, trimmed_bucket).await?;

    let existing_policy: Option<String> = match s3_client
        .get_bucket_policy()
        .bucket(trimmed_bucket)
        .send()
        .await
    {
        Ok(resp) => resp.policy().map(|s| s.to_string()),
        Err(err) => {
            if S3ProvideErrorMetadata::code(&err) == Some("NoSuchBucketPolicy") {
                None
            } else {
                return Err(format!(
                    "Failed to read S3 bucket policy for \"{}\": {}",
                    trimmed_bucket,
                    format_aws_err(&err)
                ));
            }
        }
    };

    let (merged_policy, changed) =
        merge_ses_bucket_policy(existing_policy.as_deref(), trimmed_bucket, account_id.as_deref())?;

    if !changed {
        return Ok(format!(
            "S3 bucket \"{}\" already permits Amazon SES writes (AllowSESPuts).",
            trimmed_bucket
        ));
    }

    s3_client
        .put_bucket_policy()
        .bucket(trimmed_bucket)
        .policy(merged_policy)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to update S3 bucket policy for \"{}\": {}",
                trimmed_bucket,
                format_aws_err(&e)
            )
        })?;

    Ok(format!(
        "Applied AllowSESPuts bucket policy to S3 bucket \"{}\".",
        trimmed_bucket
    ))
}

fn clean_recipients(recipients: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for raw in recipients {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && !out.iter().any(|existing: &String| existing == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn build_s3_action(
    input: &SesReceiptRuleInput,
    region: &str,
    account_id: Option<&str>,
) -> Result<ReceiptAction, String> {
    let bucket_name = input.bucket_name.trim();
    if bucket_name.is_empty() {
        return Err("S3 bucket name is required for the S3 delivery action.".to_string());
    }

    let prefix = input
        .object_key_prefix
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let explicit_kms = input
        .kms_key_arn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let kms_key_arn = if input.encrypt_message.unwrap_or(false) || explicit_kms.is_some() {
        if let Some(arn) = explicit_kms {
            Some(arn)
        } else if let Some(acct) = account_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(format!("arn:aws:kms:{}:{}:alias/aws/ses", region, acct))
        } else {
            return Err(
                "Could not determine AWS account ID for default aws/ses KMS key ARN. Provide an explicit KMS Key ARN or disable message encryption."
                    .to_string(),
            );
        }
    } else {
        None
    };

    let iam_role_arn = input
        .iam_role_arn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let topic_arn = input
        .topic_arn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let s3_action = S3Action::builder()
        .bucket_name(bucket_name)
        .set_object_key_prefix(prefix)
        .set_kms_key_arn(kms_key_arn)
        .set_iam_role_arn(iam_role_arn)
        .set_topic_arn(topic_arn)
        .build()
        .map_err(|e| format!("Failed to build S3 delivery action: {}", e))?;

    Ok(ReceiptAction::builder().s3_action(s3_action).build())
}

fn extract_rule_dto(rule: &ReceiptRule) -> SesReceiptRuleDto {
    let mut s3_action_dto: Option<SesS3ActionDto> = None;
    let mut other_action_types: Vec<String> = Vec::new();

    for action in rule.actions() {
        if let Some(s3) = action.s3_action() {
            if s3_action_dto.is_none() {
                s3_action_dto = Some(SesS3ActionDto {
                    bucket_name: s3.bucket_name().to_string(),
                    object_key_prefix: s3.object_key_prefix().unwrap_or_default().to_string(),
                    kms_key_arn: s3.kms_key_arn().unwrap_or_default().to_string(),
                    iam_role_arn: s3.iam_role_arn().unwrap_or_default().to_string(),
                    topic_arn: s3.topic_arn().unwrap_or_default().to_string(),
                });
            } else {
                other_action_types.push("S3Action".to_string());
            }
        }
        if action.lambda_action().is_some() {
            other_action_types.push("LambdaAction".to_string());
        }
        if action.sns_action().is_some() {
            other_action_types.push("SNSAction".to_string());
        }
        if action.workmail_action().is_some() {
            other_action_types.push("WorkmailAction".to_string());
        }
        if action.bounce_action().is_some() {
            other_action_types.push("BounceAction".to_string());
        }
        if action.stop_action().is_some() {
            other_action_types.push("StopAction".to_string());
        }
        if action.add_header_action().is_some() {
            other_action_types.push("AddHeaderAction".to_string());
        }
        if action.connect_action().is_some() {
            other_action_types.push("ConnectAction".to_string());
        }
    }

    let tls_policy = match rule.tls_policy() {
        Some(TlsPolicy::Require) => "Require".to_string(),
        Some(TlsPolicy::Optional) => "Optional".to_string(),
        Some(other) => other.as_str().to_string(),
        None => "Optional".to_string(),
    };

    SesReceiptRuleDto {
        name: rule.name().to_string(),
        enabled: rule.enabled(),
        tls_policy,
        scan_enabled: rule.scan_enabled(),
        recipients: rule.recipients().to_vec(),
        s3_action: s3_action_dto,
        other_action_types,
    }
}

fn non_s3_actions_from_rule(rule: &ReceiptRule) -> Vec<ReceiptAction> {
    let mut actions = Vec::new();
    for action in rule.actions() {
        if action.s3_action().is_none() {
            actions.push(action.clone());
        }
    }
    actions
}

fn parse_tls_policy(raw: Option<&str>) -> TlsPolicy {
    match raw.map(str::trim) {
        Some(s) if s.eq_ignore_ascii_case("Require") => TlsPolicy::Require,
        _ => TlsPolicy::Optional,
    }
}

fn append_bucket_policy_hint(err_msg: String, bucket_name: &str) -> String {
    let lower = err_msg.to_ascii_lowercase();
    if lower.contains("could not write to bucket")
        || lower.contains("bucket")
            && (lower.contains("permission") || lower.contains("access") || lower.contains("denied"))
    {
        format!(
            "{} (Tip: enable \"Ensure S3 bucket policy\" or click \"Apply SES Bucket Policy\" for bucket \"{}\" so Amazon SES has s3:PutObject permission.)",
            err_msg,
            bucket_name.trim()
        )
    } else {
        err_msg
    }
}

pub async fn list_ses_receipt_rule_sets(
    profile: &str,
) -> Result<Vec<SesReceiptRuleSetSummaryDto>, String> {
    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    let active_name: Option<String> = client
        .describe_active_receipt_rule_set()
        .send()
        .await
        .ok()
        .and_then(|resp| resp.metadata().and_then(|m| m.name().map(|s| s.to_string())));

    let mut rule_sets = Vec::new();
    let mut next_token: Option<String> = None;

    loop {
        let mut req = client.list_receipt_rule_sets();
        if let Some(ref token) = next_token {
            req = req.next_token(token);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("Failed to load SES receipt rule sets: {}", format_aws_err(&e)))?;

        for meta in resp.rule_sets() {
            let name = meta.name().unwrap_or_default().to_string();
            if name.is_empty() {
                continue;
            }
            let created_timestamp = meta
                .created_timestamp()
                .map(|t| t.to_string())
                .unwrap_or_else(|| "-".to_string());
            let is_active = active_name.as_deref() == Some(name.as_str());
            rule_sets.push(SesReceiptRuleSetSummaryDto {
                name,
                created_timestamp,
                is_active,
            });
        }

        next_token = resp.next_token().map(|s| s.to_string());
        if next_token.is_none() {
            break;
        }
    }

    rule_sets.sort_by(|a, b| b.is_active.cmp(&a.is_active).then_with(|| a.name.cmp(&b.name)));
    Ok(rule_sets)
}

pub async fn describe_ses_receipt_rule_set(
    profile: &str,
    rule_set_name: &str,
) -> Result<SesReceiptRuleSetDetailDto, String> {
    let valid_name = validate_ses_name(rule_set_name, "Rule set name")?;
    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    let resp = client
        .describe_receipt_rule_set()
        .rule_set_name(&valid_name)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to describe SES receipt rule set \"{}\": {}",
                valid_name,
                format_aws_err(&e)
            )
        })?;

    let active_name: Option<String> = client
        .describe_active_receipt_rule_set()
        .send()
        .await
        .ok()
        .and_then(|r| r.metadata().and_then(|m| m.name().map(|s| s.to_string())));

    let created_timestamp = resp
        .metadata()
        .and_then(|m| m.created_timestamp())
        .map(|t| t.to_string())
        .unwrap_or_else(|| "-".to_string());
    let name = resp
        .metadata()
        .and_then(|m| m.name())
        .unwrap_or(&valid_name)
        .to_string();
    let rules = resp.rules().iter().map(extract_rule_dto).collect();

    Ok(SesReceiptRuleSetDetailDto {
        is_active: active_name.as_deref() == Some(name.as_str()),
        name,
        created_timestamp,
        rules,
    })
}

pub async fn create_ses_receipt_rule_set(
    profile: &str,
    rule_set_name: &str,
    set_active: bool,
) -> Result<String, String> {
    let valid_name = validate_ses_name(rule_set_name, "Rule set name")?;
    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    client
        .create_receipt_rule_set()
        .rule_set_name(&valid_name)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to create SES receipt rule set \"{}\": {}",
                valid_name,
                format_aws_err(&e)
            )
        })?;

    if set_active {
        client
            .set_active_receipt_rule_set()
            .rule_set_name(&valid_name)
            .send()
            .await
            .map_err(|e| {
                format!(
                    "Created rule set \"{}\", but failed to set it active: {}",
                    valid_name,
                    format_aws_err(&e)
                )
            })?;
        return Ok(format!(
            "Created and activated SES receipt rule set \"{}\".",
            valid_name
        ));
    }

    Ok(format!("Created SES receipt rule set \"{}\".", valid_name))
}

pub async fn set_active_ses_receipt_rule_set(
    profile: &str,
    rule_set_name: Option<&str>,
) -> Result<String, String> {
    let cleaned = rule_set_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| validate_ses_name(s, "Rule set name"))
        .transpose()?;

    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    client
        .set_active_receipt_rule_set()
        .set_rule_set_name(cleaned.clone())
        .send()
        .await
        .map_err(|e| format!("Failed to update active SES receipt rule set: {}", format_aws_err(&e)))?;

    match cleaned {
        Some(name) => Ok(format!("Activated SES receipt rule set \"{}\".", name)),
        None => Ok("Deactivated active SES receipt rule set.".to_string()),
    }
}

pub async fn delete_ses_receipt_rule_set(
    profile: &str,
    rule_set_name: &str,
) -> Result<String, String> {
    let valid_name = validate_ses_name(rule_set_name, "Rule set name")?;
    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    client
        .delete_receipt_rule_set()
        .rule_set_name(&valid_name)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to delete SES receipt rule set \"{}\": {}",
                valid_name,
                format_aws_err(&e)
            )
        })?;

    Ok(format!("Deleted SES receipt rule set \"{}\".", valid_name))
}

pub async fn create_ses_receipt_rule(
    profile: &str,
    rule_set_name: &str,
    input: SesReceiptRuleInput,
) -> Result<String, String> {
    let valid_set = validate_ses_name(rule_set_name, "Rule set name")?;
    let valid_rule = validate_ses_name(&input.name, "Rule name")?;
    let bucket_name = input.bucket_name.trim();
    if bucket_name.is_empty() {
        return Err("S3 bucket name is required.".to_string());
    }

    let mut policy_note = String::new();
    if input.ensure_bucket_policy.unwrap_or(false) {
        let msg = ensure_ses_s3_bucket_policy(profile, bucket_name).await?;
        policy_note = format!(" ({})", msg);
    }

    let config = build_sdk_config(profile, None).await?;
    let region = config
        .region()
        .map(|r| r.as_ref().to_string())
        .unwrap_or_else(|| "us-east-1".to_string());
    let need_account_id = input.encrypt_message.unwrap_or(false)
        && input
            .kms_key_arn
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none();
    let account_id = if need_account_id {
        resolve_account_id(&config).await
    } else {
        None
    };

    let s3_action = build_s3_action(&input, &region, account_id.as_deref())?;
    let recipients = clean_recipients(&input.recipients);
    let rule = ReceiptRule::builder()
        .name(&valid_rule)
        .enabled(input.enabled)
        .tls_policy(parse_tls_policy(input.tls_policy.as_deref()))
        .scan_enabled(input.scan_enabled)
        .set_recipients(if recipients.is_empty() {
            None
        } else {
            Some(recipients)
        })
        .actions(s3_action)
        .build()
        .map_err(|e| format!("Failed to build SES receipt rule: {}", e))?;

    let after = input
        .after_rule_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let client = SesClient::new(&config);
    client
        .create_receipt_rule()
        .rule_set_name(&valid_set)
        .set_after(after)
        .rule(rule)
        .send()
        .await
        .map_err(|e| {
            append_bucket_policy_hint(
                format!(
                    "Failed to create receipt rule \"{}\": {}",
                    valid_rule,
                    format_aws_err(&e)
                ),
                bucket_name,
            )
        })?;

    Ok(format!(
        "Created SES receipt rule \"{}\" delivering to s3://{}{}.",
        valid_rule, bucket_name, policy_note
    ))
}

pub async fn update_ses_receipt_rule(
    profile: &str,
    rule_set_name: &str,
    input: SesReceiptRuleInput,
) -> Result<String, String> {
    let valid_set = validate_ses_name(rule_set_name, "Rule set name")?;
    let valid_rule = validate_ses_name(&input.name, "Rule name")?;
    let bucket_name = input.bucket_name.trim();
    if bucket_name.is_empty() {
        return Err("S3 bucket name is required.".to_string());
    }

    let mut policy_note = String::new();
    if input.ensure_bucket_policy.unwrap_or(false) {
        let msg = ensure_ses_s3_bucket_policy(profile, bucket_name).await?;
        policy_note = format!(" ({})", msg);
    }

    let config = build_sdk_config(profile, None).await?;
    let region = config
        .region()
        .map(|r| r.as_ref().to_string())
        .unwrap_or_else(|| "us-east-1".to_string());
    let need_account_id = input.encrypt_message.unwrap_or(false)
        && input
            .kms_key_arn
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none();
    let account_id = if need_account_id {
        resolve_account_id(&config).await
    } else {
        None
    };

    let client = SesClient::new(&config);
    let existing_set = client
        .describe_receipt_rule_set()
        .rule_set_name(&valid_set)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to load rule set \"{}\" before updating rule: {}",
                valid_set,
                format_aws_err(&e)
            )
        })?;

    let existing_rule = existing_set
        .rules()
        .iter()
        .find(|r| r.name() == valid_rule)
        .ok_or_else(|| format!("Receipt rule \"{}\" not found in rule set \"{}\".", valid_rule, valid_set))?;

    let mut actions = vec![build_s3_action(&input, &region, account_id.as_deref())?];
    actions.extend(non_s3_actions_from_rule(existing_rule));

    let recipients = clean_recipients(&input.recipients);
    let updated_rule = ReceiptRule::builder()
        .name(&valid_rule)
        .enabled(input.enabled)
        .tls_policy(parse_tls_policy(input.tls_policy.as_deref()))
        .scan_enabled(input.scan_enabled)
        .set_recipients(if recipients.is_empty() {
            None
        } else {
            Some(recipients)
        })
        .set_actions(Some(actions))
        .build()
        .map_err(|e| format!("Failed to build updated SES receipt rule: {}", e))?;

    client
        .update_receipt_rule()
        .rule_set_name(&valid_set)
        .rule(updated_rule)
        .send()
        .await
        .map_err(|e| {
            append_bucket_policy_hint(
                format!(
                    "Failed to update receipt rule \"{}\": {}",
                    valid_rule,
                    format_aws_err(&e)
                ),
                bucket_name,
            )
        })?;

    Ok(format!(
        "Updated SES receipt rule \"{}\" (s3://{}){}.",
        valid_rule, bucket_name, policy_note
    ))
}

pub async fn toggle_ses_receipt_rule(
    profile: &str,
    rule_set_name: &str,
    rule_name: &str,
    enabled: bool,
) -> Result<String, String> {
    let valid_set = validate_ses_name(rule_set_name, "Rule set name")?;
    let valid_rule = validate_ses_name(rule_name, "Rule name")?;
    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    let existing_set = client
        .describe_receipt_rule_set()
        .rule_set_name(&valid_set)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to load rule set \"{}\" before toggling rule: {}",
                valid_set,
                format_aws_err(&e)
            )
        })?;

    let existing_rule = existing_set
        .rules()
        .iter()
        .find(|r| r.name() == valid_rule)
        .ok_or_else(|| format!("Receipt rule \"{}\" not found in rule set \"{}\".", valid_rule, valid_set))?;

    let mut builder = ReceiptRule::builder()
        .name(existing_rule.name())
        .enabled(enabled)
        .scan_enabled(existing_rule.scan_enabled())
        .set_recipients(if existing_rule.recipients().is_empty() {
            None
        } else {
            Some(existing_rule.recipients().to_vec())
        })
        .set_actions(if existing_rule.actions().is_empty() {
            None
        } else {
            Some(existing_rule.actions().to_vec())
        });

    if let Some(tls) = existing_rule.tls_policy() {
        builder = builder.tls_policy(tls.clone());
    }

    let updated = builder
        .build()
        .map_err(|e| format!("Failed to build toggled SES receipt rule: {}", e))?;

    client
        .update_receipt_rule()
        .rule_set_name(&valid_set)
        .rule(updated)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to {} receipt rule \"{}\": {}",
                if enabled { "enable" } else { "disable" },
                valid_rule,
                format_aws_err(&e)
            )
        })?;

    Ok(format!(
        "{} SES receipt rule \"{}\".",
        if enabled { "Enabled" } else { "Disabled" },
        valid_rule
    ))
}

pub async fn delete_ses_receipt_rule(
    profile: &str,
    rule_set_name: &str,
    rule_name: &str,
) -> Result<String, String> {
    let valid_set = validate_ses_name(rule_set_name, "Rule set name")?;
    let valid_rule = validate_ses_name(rule_name, "Rule name")?;
    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    client
        .delete_receipt_rule()
        .rule_set_name(&valid_set)
        .rule_name(&valid_rule)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to delete SES receipt rule \"{}\": {}",
                valid_rule,
                format_aws_err(&e)
            )
        })?;

    Ok(format!("Deleted SES receipt rule \"{}\".", valid_rule))
}

pub async fn reorder_ses_receipt_rule_set(
    profile: &str,
    rule_set_name: &str,
    rule_names: Vec<String>,
) -> Result<String, String> {
    let valid_set = validate_ses_name(rule_set_name, "Rule set name")?;
    let config = build_sdk_config(profile, None).await?;
    let client = SesClient::new(&config);

    client
        .reorder_receipt_rule_set()
        .rule_set_name(&valid_set)
        .set_rule_names(Some(rule_names))
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to reorder SES receipt rule set \"{}\": {}",
                valid_set,
                format_aws_err(&e)
            )
        })?;

    Ok(format!("Reordered rules in \"{}\".", valid_set))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_ses_name() {
        assert_eq!(validate_ses_name("amygdalaai.com", "Rule name").unwrap(), "amygdalaai.com");
        assert_eq!(validate_ses_name("stdweed2b", "Rule set name").unwrap(), "stdweed2b");
        assert_eq!(validate_ses_name("a", "Rule name").unwrap(), "a");
        assert_eq!(validate_ses_name("rule_1-2.test", "Rule name").unwrap(), "rule_1-2.test");

        assert!(validate_ses_name("", "Rule name").is_err());
        assert!(validate_ses_name("   ", "Rule name").is_err());
        assert!(validate_ses_name("-bad", "Rule name").is_err());
        assert!(validate_ses_name("bad.", "Rule name").is_err());
        assert!(validate_ses_name("bad space", "Rule name").is_err());
        let too_long = "a".repeat(65);
        assert!(validate_ses_name(&too_long, "Rule name").is_err());
    }

    #[test]
    fn test_merge_ses_bucket_policy() {
        let (policy_json, changed) =
            merge_ses_bucket_policy(None, "acme-inbound-mail", Some("123456789012")).unwrap();
        assert!(changed);
        let parsed: Value = serde_json::from_str(&policy_json).unwrap();
        let stmts = parsed["Statement"].as_array().unwrap();
        assert_eq!(stmts.len(), 1);
        assert_eq!(stmts[0]["Sid"], "AllowSESPuts");
        assert_eq!(stmts[0]["Principal"]["Service"], "ses.amazonaws.com");
        assert_eq!(stmts[0]["Action"], "s3:PutObject");
        assert_eq!(stmts[0]["Resource"], "arn:aws:s3:::acme-inbound-mail/*");
        assert_eq!(
            stmts[0]["Condition"]["StringEquals"]["AWS:SourceAccount"],
            "123456789012"
        );

        // Idempotent on second call
        let (_again, changed_again) =
            merge_ses_bucket_policy(Some(&policy_json), "acme-inbound-mail", Some("123456789012"))
                .unwrap();
        assert!(!changed_again);

        // Preserves unrelated statement when appending AllowSESPuts
        let existing = r#"{
          "Version": "2012-10-17",
          "Statement": [
            {
              "Sid": "ExistingRead",
              "Effect": "Allow",
              "Principal": { "AWS": "arn:aws:iam::123456789012:root" },
              "Action": "s3:GetObject",
              "Resource": "arn:aws:s3:::acme-inbound-mail/*"
            }
          ]
        }"#;
        let (merged, changed_merged) =
            merge_ses_bucket_policy(Some(existing), "acme-inbound-mail", Some("123456789012"))
                .unwrap();
        assert!(changed_merged);
        let parsed_merged: Value = serde_json::from_str(&merged).unwrap();
        let merged_stmts = parsed_merged["Statement"].as_array().unwrap();
        assert_eq!(merged_stmts.len(), 2);
        assert_eq!(merged_stmts[0]["Sid"], "ExistingRead");
        assert_eq!(merged_stmts[1]["Sid"], "AllowSESPuts");
    }
}
