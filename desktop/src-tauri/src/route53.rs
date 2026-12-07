use crate::aws_client::{build_sdk_config, format_aws_err};
use aws_sdk_route53::types::{
    Change, ChangeAction, ChangeBatch, ResourceRecord, ResourceRecordSet, RrType,
};
use aws_sdk_route53::Client;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostedZoneDto {
    pub id: String,
    pub name: String,
    pub record_count: i64,
    pub is_private: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsRecordDto {
    pub name: String,
    #[serde(rename = "type")]
    pub record_type: String,
    pub value: String,
    pub ttl: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordInput {
    pub name: String,
    #[serde(rename = "type")]
    pub record_type: String,
    pub value: String,
    pub ttl: i64,
}

fn format_record_name(record_name: &str, zone_name: &str) -> String {
    let mut name = record_name.trim_end_matches('.').to_string();
    let normalized_zone = zone_name.trim_end_matches('.');
    if name.ends_with(normalized_zone) {
        let new_len = name.len().saturating_sub(normalized_zone.len());
        name.truncate(new_len);
        if name.ends_with('.') {
            name.pop();
        }
    }
    if name.is_empty() {
        "@".to_string()
    } else {
        name
    }
}

pub fn full_record_name(name: &str, zone_name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "@" {
        zone_name.to_string()
    } else {
        format!("{}.{}", trimmed, zone_name)
    }
}

pub fn extract_domain_from_identity(identity: &str) -> String {
    let trimmed = identity.trim().trim_end_matches('.');
    if let Some((_, domain)) = trimmed.rsplit_once('@') {
        domain.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn ses_inbound_mx_host(region: &str) -> String {
    let clean_region = region.trim();
    let r = if clean_region.is_empty() {
        "us-east-1"
    } else {
        clean_region
    };
    format!("inbound-smtp.{}.amazonaws.com", r)
}

pub fn ses_inbound_mx_value(region: &str) -> String {
    format!("10 {}", ses_inbound_mx_host(region))
}

pub fn find_mx_record_in_list(
    domain: &str,
    zone_name: &str,
    records: &[DnsRecordDto],
) -> Option<String> {
    let clean_domain = extract_domain_from_identity(domain).to_ascii_lowercase();
    if clean_domain.is_empty() {
        return None;
    }
    records.iter().find_map(|r| {
        if r.record_type == "MX"
            && full_record_name(&r.name, zone_name)
                .trim_end_matches('.')
                .to_ascii_lowercase()
                == clean_domain
        {
            Some(r.value.clone())
        } else {
            None
        }
    })
}

pub fn check_ses_mx_record_in_list(
    domain: &str,
    zone_name: &str,
    region: &str,
    records: &[DnsRecordDto],
) -> bool {
    let expected_host = ses_inbound_mx_host(region).to_ascii_lowercase();
    find_mx_record_in_list(domain, zone_name, records)
        .map(|val| val.to_ascii_lowercase().contains(&expected_host))
        .unwrap_or(false)
}

pub fn check_dmarc_record_in_list(
    domain: &str,
    zone_name: &str,
    records: &[DnsRecordDto],
) -> bool {
    let clean_domain = extract_domain_from_identity(domain).to_ascii_lowercase();
    if clean_domain.is_empty() {
        return false;
    }
    let expected_fqdn = format!("_dmarc.{}", clean_domain);
    records.iter().any(|r| {
        r.record_type == "TXT"
            && full_record_name(&r.name, zone_name)
                .trim_end_matches('.')
                .to_ascii_lowercase()
                == expected_fqdn
            && r.value.to_ascii_lowercase().contains("v=dmarc1")
    })
}

pub fn check_dkim_records_in_list(
    domain: &str,
    zone_name: &str,
    dkim_tokens: &[String],
    records: &[DnsRecordDto],
) -> bool {
    if dkim_tokens.is_empty() {
        return false;
    }
    let clean_domain = extract_domain_from_identity(domain).to_ascii_lowercase();
    dkim_tokens.iter().all(|token| {
        let trimmed_token = token.trim().to_ascii_lowercase();
        if trimmed_token.is_empty() {
            return false;
        }
        let expected_fqdn = format!("{}._domainkey.{}", trimmed_token, clean_domain);
        records.iter().any(|r| {
            r.record_type == "CNAME"
                && full_record_name(&r.name, zone_name)
                    .trim_end_matches('.')
                    .to_ascii_lowercase()
                    == expected_fqdn
        })
    })
}

pub async fn list_hosted_zones(profile: &str) -> Result<Vec<HostedZoneDto>, String> {
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Client::new(&config);

    let resp = client
        .list_hosted_zones()
        .send()
        .await
        .map_err(|e| format!("Failed to load hosted zones: {}", format_aws_err(&e)))?;

    let zones = resp
        .hosted_zones()
        .iter()
        .map(|z| HostedZoneDto {
            id: z.id().to_string(),
            name: z.name().to_string(),
            record_count: z.resource_record_set_count().unwrap_or(0),
            is_private: z.config().map(|c| c.private_zone()).unwrap_or(false),
        })
        .collect();

    Ok(zones)
}

pub async fn list_dns_records(
    profile: &str,
    zone_id: &str,
    zone_name: &str,
) -> Result<Vec<DnsRecordDto>, String> {
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Client::new(&config);

    let resp = client
        .list_resource_record_sets()
        .hosted_zone_id(zone_id)
        .max_items(300)
        .send()
        .await
        .map_err(|e| format!("Failed to load DNS records: {}", format_aws_err(&e)))?;

    let supported = ["A", "AAAA", "CNAME", "MX", "TXT", "NS", "CAA", "HTTPS"];
    let records = resp
        .resource_record_sets()
        .iter()
        .filter(|r| supported.contains(&r.r#type().as_str()))
        .map(|r| {
            let value = r
                .resource_records()
                .iter()
                .map(|rr| rr.value().to_string())
                .collect::<Vec<_>>()
                .join(", ");
            DnsRecordDto {
                name: format_record_name(r.name(), zone_name),
                record_type: r.r#type().as_str().to_string(),
                value,
                ttl: r.ttl().unwrap_or(300),
            }
        })
        .collect();

    Ok(records)
}

pub fn normalize_caa_value(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("CAA record value cannot be empty.".to_string());
    }

    let first_ws = trimmed.find(char::is_whitespace).ok_or_else(|| {
        format!(
            "Invalid CAA record value \"{}\". Expected format: <flags> <tag> \"<value>\" (e.g. 0 issue \"letsencrypt.org\").",
            trimmed
        )
    })?;
    let flags_tok = &trimmed[..first_ws];
    let after_flags = trimmed[first_ws..].trim_start();
    let second_ws = after_flags.find(char::is_whitespace).ok_or_else(|| {
        format!(
            "Invalid CAA record value \"{}\". Expected format: <flags> <tag> \"<value>\" (e.g. 0 issue \"letsencrypt.org\").",
            trimmed
        )
    })?;
    let tag_tok = &after_flags[..second_ws];
    let val_tok = after_flags[second_ws..].trim();

    if val_tok.is_empty() {
        return Err(format!(
            "Invalid CAA record value \"{}\". Expected format: <flags> <tag> \"<value>\" (e.g. 0 issue \"letsencrypt.org\").",
            trimmed
        ));
    }

    if !flags_tok.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!(
            "Invalid CAA flags \"{}\". Flags must be an integer between 0 and 255.",
            flags_tok
        ));
    }
    let flags_num: u8 = flags_tok.parse::<u8>().map_err(|_| {
        format!(
            "Invalid CAA flags \"{}\". Flags must be an integer between 0 and 255.",
            flags_tok
        )
    })?;

    if tag_tok.is_empty() || !tag_tok.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(format!(
            "Invalid CAA tag \"{}\". Tag must be ASCII alphanumeric (e.g. issue, issuewild, iodef).",
            tag_tok
        ));
    }
    let tag_lower = tag_tok.to_ascii_lowercase();

    let normalized_value = if val_tok.len() >= 2 && val_tok.starts_with('"') && val_tok.ends_with('"') {
        val_tok.to_string()
    } else if val_tok.contains('"') {
        return Err(format!(
            "Invalid CAA value \"{}\". Double quotes must wrap the entire value or be omitted.",
            val_tok
        ));
    } else {
        format!("\"{}\"", val_tok)
    };

    Ok(format!("{} {} {}", flags_num, tag_lower, normalized_value))
}

pub fn normalize_https_value(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("HTTPS record value cannot be empty.".to_string());
    }

    let first_ws = trimmed.find(char::is_whitespace).ok_or_else(|| {
        format!(
            "Invalid HTTPS record value \"{}\". Expected format: <priority> <target> [params] (e.g. 1 . alpn=\"h3,h2\").",
            trimmed
        )
    })?;
    let priority_tok = &trimmed[..first_ws];
    let after_priority = trimmed[first_ws..].trim_start();
    if after_priority.is_empty() {
        return Err(format!(
            "Invalid HTTPS record value \"{}\". Expected format: <priority> <target> [params] (e.g. 1 . alpn=\"h3,h2\").",
            trimmed
        ));
    }

    let (target_tok, params_tok) = match after_priority.find(char::is_whitespace) {
        Some(idx) => (&after_priority[..idx], after_priority[idx..].trim()),
        None => (after_priority, ""),
    };

    if !priority_tok.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!(
            "Invalid HTTPS priority \"{}\". Priority must be an integer between 0 and 65535 (0 for AliasMode, 1-65535 for ServiceMode).",
            priority_tok
        ));
    }
    let priority_num: u16 = priority_tok.parse::<u16>().map_err(|_| {
        format!(
            "Invalid HTTPS priority \"{}\". Priority must be an integer between 0 and 65535 (0 for AliasMode, 1-65535 for ServiceMode).",
            priority_tok
        )
    })?;

    if target_tok.is_empty() {
        return Err(format!(
            "Invalid HTTPS record value \"{}\". Expected format: <priority> <target> [params] (e.g. 1 . alpn=\"h3,h2\").",
            trimmed
        ));
    }

    if priority_num == 0 && !params_tok.is_empty() {
        return Err(
            "HTTPS AliasMode (priority 0) must not include SvcParams. Use priority 1-65535 for ServiceMode (e.g. 1 . alpn=\"h3,h2\")."
                .to_string(),
        );
    }

    if params_tok.is_empty() {
        Ok(format!("{} {}", priority_num, target_tok))
    } else {
        Ok(format!("{} {} {}", priority_num, target_tok, params_tok))
    }
}

pub fn parse_record_values(record_type: &str, raw_value: &str) -> Result<Vec<String>, String> {
    let lines: Vec<&str> = raw_value
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();

    if lines.is_empty() {
        return Err("Record value is required.".to_string());
    }

    if record_type.eq_ignore_ascii_case("CAA") {
        lines.into_iter().map(normalize_caa_value).collect()
    } else if record_type.eq_ignore_ascii_case("HTTPS") {
        lines.into_iter().map(normalize_https_value).collect()
    } else {
        Ok(lines.into_iter().map(|s| s.to_string()).collect())
    }
}

pub async fn create_dns_record(
    profile: &str,
    zone_id: &str,
    zone_name: &str,
    record: RecordInput,
) -> Result<(), String> {
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Client::new(&config);

    let fqdn = full_record_name(&record.name, zone_name);
    let rr_type = RrType::from(record.record_type.as_str());

    let values = parse_record_values(&record.record_type, &record.value)?;
    let mut resource_records = Vec::with_capacity(values.len());
    for val in values {
        let rr = ResourceRecord::builder()
            .value(val)
            .build()
            .map_err(|e| format!("Invalid record value: {}", e))?;
        resource_records.push(rr);
    }

    let rrs = ResourceRecordSet::builder()
        .name(fqdn)
        .r#type(rr_type)
        .ttl(record.ttl)
        .set_resource_records(Some(resource_records))
        .build()
        .map_err(|e| format!("Invalid record set: {}", e))?;

    let change = Change::builder()
        .action(ChangeAction::Create)
        .resource_record_set(rrs)
        .build()
        .map_err(|e| format!("Invalid change: {}", e))?;

    let batch = ChangeBatch::builder()
        .changes(change)
        .build()
        .map_err(|e| format!("Invalid change batch: {}", e))?;

    client
        .change_resource_record_sets()
        .hosted_zone_id(zone_id)
        .change_batch(batch)
        .send()
        .await
        .map_err(|e| format!("Failed to add record: {}", format_aws_err(&e)))?;

    Ok(())
}

pub async fn delete_dns_record(
    profile: &str,
    zone_id: &str,
    zone_name: &str,
    record: RecordInput,
) -> Result<(), String> {
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Client::new(&config);

    let fqdn = full_record_name(&record.name, zone_name);
    let rr_type = RrType::from(record.record_type.as_str());

    let mut resource_records = Vec::new();
    for val in record.value.split(", ").filter(|v| !v.is_empty()) {
        let rr = ResourceRecord::builder()
            .value(val)
            .build()
            .map_err(|e| format!("Invalid record value: {}", e))?;
        resource_records.push(rr);
    }
    if resource_records.is_empty() {
        return Err("Record value cannot be empty.".to_string());
    }

    let rrs = ResourceRecordSet::builder()
        .name(fqdn)
        .r#type(rr_type)
        .ttl(record.ttl)
        .set_resource_records(Some(resource_records))
        .build()
        .map_err(|e| format!("Invalid record set: {}", e))?;

    let change = Change::builder()
        .action(ChangeAction::Delete)
        .resource_record_set(rrs)
        .build()
        .map_err(|e| format!("Invalid change: {}", e))?;

    let batch = ChangeBatch::builder()
        .changes(change)
        .build()
        .map_err(|e| format!("Invalid change batch: {}", e))?;

    client
        .change_resource_record_sets()
        .hosted_zone_id(zone_id)
        .change_batch(batch)
        .send()
        .await
        .map_err(|e| format!("Failed to delete record: {}", format_aws_err(&e)))?;

    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchedZoneInfo {
    pub profile: String,
    pub zone_id: String,
    pub zone_name: String,
}

fn domain_matches_zone(domain: &str, zone_name: &str) -> bool {
    let norm_domain = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    let norm_zone = zone_name.trim().trim_end_matches('.').to_ascii_lowercase();
    if norm_domain.is_empty() || norm_zone.is_empty() {
        return false;
    }
    norm_domain == norm_zone || norm_domain.ends_with(&format!(".{}", norm_zone))
}

pub async fn load_all_zones_across_profiles(
    primary_profile: &str,
) -> Vec<(String, HostedZoneDto)> {
    let mut profiles_to_check = vec![primary_profile.to_string()];
    if let Ok(all_profiles) = crate::profiles::get_aws_profiles() {
        for p in all_profiles {
            if !profiles_to_check.contains(&p.profile) {
                profiles_to_check.push(p.profile);
            }
        }
    }

    let mut all_zones = Vec::new();
    for prof in profiles_to_check {
        if let Ok(zones) = list_hosted_zones(&prof).await {
            for z in zones {
                all_zones.push((prof.clone(), z));
            }
        }
    }
    all_zones
}

pub fn match_domain_in_zones(
    domain: &str,
    zones: &[(String, HostedZoneDto)],
) -> Option<MatchedZoneInfo> {
    let mut best: Option<&(String, HostedZoneDto)> = None;
    for entry in zones {
        let (_, z) = entry;
        if !domain_matches_zone(domain, &z.name) {
            continue;
        }
        match best {
            None => best = Some(entry),
            Some((_, current_best)) => {
                // Prefer public zone over private zone, then longest zone name match
                let best_public = !current_best.is_private;
                let cand_public = !z.is_private;
                if (cand_public && !best_public)
                    || (cand_public == best_public && z.name.len() > current_best.name.len())
                {
                    best = Some(entry);
                }
            }
        }
    }
    best.map(|(prof, z)| MatchedZoneInfo {
        profile: prof.clone(),
        zone_id: z.id.clone(),
        zone_name: z.name.clone(),
    })
}

pub async fn upsert_ses_dns_records(
    zone_profile: &str,
    zone_id: &str,
    domain: &str,
    dkim_tokens: &[String],
    include_dmarc: bool,
) -> Result<usize, String> {
    let config = build_sdk_config(zone_profile, Some("us-east-1")).await?;
    let client = Client::new(&config);
    let clean_domain = extract_domain_from_identity(domain);
    if clean_domain.is_empty() {
        return Err("Domain name cannot be empty.".to_string());
    }

    let mut changes = Vec::new();
    for token in dkim_tokens {
        let trimmed_token = token.trim();
        if trimmed_token.is_empty() {
            continue;
        }
        let record_fqdn = format!("{}._domainkey.{}.", trimmed_token, clean_domain);
        let record_target = format!("{}.dkim.amazonses.com", trimmed_token);

        let rr = ResourceRecord::builder()
            .value(record_target)
            .build()
            .map_err(|e| format!("Invalid DKIM record value: {}", e))?;

        let rrs = ResourceRecordSet::builder()
            .name(record_fqdn)
            .r#type(RrType::Cname)
            .ttl(300)
            .resource_records(rr)
            .build()
            .map_err(|e| format!("Invalid DKIM record set: {}", e))?;

        let change = Change::builder()
            .action(ChangeAction::Upsert)
            .resource_record_set(rrs)
            .build()
            .map_err(|e| format!("Invalid DKIM change: {}", e))?;

        changes.push(change);
    }

    if include_dmarc {
        let dmarc_fqdn = format!("_dmarc.{}.", clean_domain);
        let dmarc_rr = ResourceRecord::builder()
            .value("\"v=DMARC1; p=none;\"")
            .build()
            .map_err(|e| format!("Invalid DMARC record value: {}", e))?;

        let dmarc_rrs = ResourceRecordSet::builder()
            .name(dmarc_fqdn)
            .r#type(RrType::Txt)
            .ttl(300)
            .resource_records(dmarc_rr)
            .build()
            .map_err(|e| format!("Invalid DMARC record set: {}", e))?;

        let dmarc_change = Change::builder()
            .action(ChangeAction::Upsert)
            .resource_record_set(dmarc_rrs)
            .build()
            .map_err(|e| format!("Invalid DMARC change: {}", e))?;

        changes.push(dmarc_change);
    }

    if changes.is_empty() {
        return Err(format!("No DNS records to publish for \"{}\".", clean_domain));
    }

    let count = changes.len();
    let batch = ChangeBatch::builder()
        .set_changes(Some(changes))
        .build()
        .map_err(|e| format!("Invalid DNS change batch: {}", e))?;

    client
        .change_resource_record_sets()
        .hosted_zone_id(zone_id)
        .change_batch(batch)
        .send()
        .await
        .map_err(|e| format!("Failed publishing SES DNS records to Route53: {}", format_aws_err(&e)))?;

    Ok(count)
}

pub async fn upsert_ses_mx_record(
    zone_profile: &str,
    zone_id: &str,
    domain: &str,
    region: &str,
) -> Result<String, String> {
    let config = build_sdk_config(zone_profile, Some("us-east-1")).await?;
    let client = Client::new(&config);
    let clean_domain = extract_domain_from_identity(domain);
    if clean_domain.is_empty() {
        return Err("Domain name cannot be empty.".to_string());
    }

    let mx_value = ses_inbound_mx_value(region);
    let mx_fqdn = format!("{}.", clean_domain);
    let mx_rr = ResourceRecord::builder()
        .value(&mx_value)
        .build()
        .map_err(|e| format!("Invalid MX record value: {}", e))?;

    let mx_rrs = ResourceRecordSet::builder()
        .name(mx_fqdn)
        .r#type(RrType::Mx)
        .ttl(300)
        .resource_records(mx_rr)
        .build()
        .map_err(|e| format!("Invalid MX record set: {}", e))?;

    let mx_change = Change::builder()
        .action(ChangeAction::Upsert)
        .resource_record_set(mx_rrs)
        .build()
        .map_err(|e| format!("Invalid MX change: {}", e))?;

    let batch = ChangeBatch::builder()
        .changes(mx_change)
        .build()
        .map_err(|e| format!("Invalid MX change batch: {}", e))?;

    client
        .change_resource_record_sets()
        .hosted_zone_id(zone_id)
        .change_batch(batch)
        .send()
        .await
        .map_err(|e| format!("Failed publishing SES inbound MX record to Route53: {}", format_aws_err(&e)))?;

    Ok(mx_value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn route53_sdk_supports_caa_rrtype() {
        assert_eq!(RrType::from("CAA"), RrType::Caa);
        assert_eq!(RrType::Caa.as_str(), "CAA");
    }

    #[test]
    fn normalize_caa_value_accepts_and_formats_valid_inputs() {
        assert_eq!(
            normalize_caa_value(r#"0 issue "letsencrypt.org""#).unwrap(),
            r#"0 issue "letsencrypt.org""#
        );
        assert_eq!(
            normalize_caa_value("0 issue letsencrypt.org").unwrap(),
            r#"0 issue "letsencrypt.org""#
        );
        assert_eq!(
            normalize_caa_value(r#"  0   ISSUEWILD   ";"  "#).unwrap(),
            r#"0 issuewild ";""#
        );
        assert_eq!(
            normalize_caa_value("0 issuewild ;").unwrap(),
            r#"0 issuewild ";""#
        );
        assert_eq!(
            normalize_caa_value(r#"128 iodef "mailto:security@example.com""#).unwrap(),
            r#"128 iodef "mailto:security@example.com""#
        );
        assert_eq!(
            normalize_caa_value(r#"0 issue """#).unwrap(),
            r#"0 issue """#
        );
        assert_eq!(
            normalize_caa_value(r#"0 issue "letsencrypt.org; validationmethods=dns-01""#).unwrap(),
            r#"0 issue "letsencrypt.org; validationmethods=dns-01""#
        );
    }

    #[test]
    fn normalize_caa_value_rejects_invalid_inputs() {
        assert!(normalize_caa_value("").is_err());
        assert!(normalize_caa_value("   ").is_err());
        assert!(normalize_caa_value(r#"256 issue "x""#).is_err());
        assert!(normalize_caa_value(r#"-1 issue "x""#).is_err());
        assert!(normalize_caa_value(r#"0 bad-tag "x""#).is_err());
        assert!(normalize_caa_value("0 issue").is_err());
        assert!(normalize_caa_value(r#"0 issue "unclosed"#).is_err());
    }

    #[test]
    fn parse_record_values_handles_multiline_caa_and_passthrough() {
        let caa = parse_record_values(
            "CAA",
            "0 issue \"amazon.com\"\n\n  0 ISSUEWILD ;  \n",
        )
        .unwrap();
        assert_eq!(
            caa,
            vec![
                r#"0 issue "amazon.com""#.to_string(),
                r#"0 issuewild ";""#.to_string(),
            ]
        );

        let a = parse_record_values("A", "  203.0.113.10 \n").unwrap();
        assert_eq!(a, vec!["203.0.113.10".to_string()]);
        assert!(parse_record_values("CAA", "   \n  ").is_err());

        let https = parse_record_values(
            "HTTPS",
            "  1   .   alpn=\"h3,h2\"  \n  10 . alpn=\"h2\" ipv4hint=\"203.0.113.10\" \n",
        )
        .unwrap();
        assert_eq!(
            https,
            vec![
                r#"1 . alpn="h3,h2""#.to_string(),
                r#"10 . alpn="h2" ipv4hint="203.0.113.10""#.to_string(),
            ]
        );
    }

    #[test]
    fn route53_sdk_supports_https_rrtype() {
        assert_eq!(RrType::from("HTTPS"), RrType::Https);
        assert_eq!(RrType::Https.as_str(), "HTTPS");
    }

    #[test]
    fn normalize_https_value_accepts_valid_inputs() {
        assert_eq!(
            normalize_https_value(r#"1 . alpn="h3,h2""#).unwrap(),
            r#"1 . alpn="h3,h2""#
        );
        assert_eq!(
            normalize_https_value(r#"  1   .   alpn="h3,h2" ipv4hint="203.0.113.10"  "#).unwrap(),
            r#"1 . alpn="h3,h2" ipv4hint="203.0.113.10""#
        );
        assert_eq!(
            normalize_https_value("0 target.example.com.").unwrap(),
            "0 target.example.com."
        );
        assert_eq!(normalize_https_value("1 .").unwrap(), "1 .");
    }

    #[test]
    fn normalize_https_value_rejects_invalid_inputs() {
        assert!(normalize_https_value("").is_err());
        assert!(normalize_https_value("   ").is_err());
        assert!(normalize_https_value("1").is_err());
        assert!(normalize_https_value(r#"65536 . alpn="h3""#).is_err());
        assert!(normalize_https_value(r#"-1 . alpn="h3""#).is_err());
        assert!(normalize_https_value(r#"0 . alpn="h3,h2""#).is_err());
    }
}
