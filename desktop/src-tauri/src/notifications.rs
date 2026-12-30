use crate::aws_client::{build_sdk_config, format_aws_err};
use crate::cost::format_epoch_secs_iso;
use aws_sdk_notifications::types::{LocaleCode, TextPartValue};
use aws_sdk_notifications::Client as NotificationsClient;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSummaryItemDto {
    pub arn: String,
    pub configuration_arn: String,
    pub category: String,
    pub hub_region: String,
    pub related_account: String,
    pub creation_time: String,
    pub headline: String,
    pub source: String,
    pub event_type: String,
    pub event_origin_region: String,
    pub event_status: String,
    pub notification_type: String,
    pub aggregation_event_type: String,
    pub event_count: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationDimensionDto {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationDetailDto {
    pub arn: String,
    pub configuration_arn: String,
    pub category: String,
    pub creation_time: String,
    pub start_time: String,
    pub end_time: String,
    pub headline: String,
    pub paragraph_summary: String,
    pub complete_description: String,
    pub source: String,
    pub event_type: String,
    pub event_origin_region: String,
    pub event_status: String,
    pub notification_type: String,
    pub source_event_detail_url: String,
    pub source_event_detail_url_display_text: String,
    pub dimensions: Vec<NotificationDimensionDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsOverviewDto {
    pub hub_regions: Vec<String>,
    pub managed_count: usize,
    pub user_count: usize,
    pub unhealthy_count: usize,
    pub alert_count: usize,
    pub managed_warning: Option<String>,
    pub user_warning: Option<String>,
    pub notifications: Vec<NotificationSummaryItemDto>,
}

pub fn expand_text_template(raw: &str, parts: &HashMap<String, String>) -> String {
    if raw.is_empty() || !raw.contains("{{") {
        return raw.to_string();
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after_open = &rest[start + 2..];
        if let Some(end) = after_open.find("}}") {
            let key = after_open[..end].trim();
            if let Some(val) = parts.get(key) {
                out.push_str(val);
            } else {
                out.push_str("{{");
                out.push_str(&after_open[..end]);
                out.push_str("}}");
            }
            rest = &after_open[end + 2..];
        } else {
            out.push_str("{{");
            rest = after_open;
            break;
        }
    }
    out.push_str(rest);
    out
}

fn flatten_text_parts(text_parts: &HashMap<String, TextPartValue>) -> HashMap<String, String> {
    let mut flat = HashMap::new();
    for (key, val) in text_parts {
        let resolved = val
            .text_by_locale()
            .and_then(|m| {
                m.get(&LocaleCode::EnUs)
                    .or_else(|| m.values().next())
                    .cloned()
            })
            .or_else(|| val.display_text().map(|s| s.to_string()))
            .or_else(|| val.url().map(|s| s.to_string()))
            .unwrap_or_default();
        if !resolved.is_empty() {
            flat.insert(key.clone(), resolved);
        }
    }
    flat
}

pub fn is_attention_notification(event_status: &str, notification_type: &str) -> bool {
    event_status.eq_ignore_ascii_case("UNHEALTHY")
        || notification_type.eq_ignore_ascii_case("ALERT")
        || notification_type.eq_ignore_ascii_case("WARNING")
}

pub async fn list_notifications(
    profile: &str,
    max_items: Option<i32>,
) -> Result<NotificationsOverviewDto, String> {
    let limit = max_items.unwrap_or(50).clamp(1, 100);
    let us_east_cfg = build_sdk_config(profile, Some("us-east-1")).await?;
    let global_client = NotificationsClient::new(&us_east_cfg);

    let mut notifications: Vec<NotificationSummaryItemDto> = Vec::new();
    let mut seen_arns: HashSet<String> = HashSet::new();
    let mut managed_count = 0usize;
    let mut user_count = 0usize;
    let mut managed_warning: Option<String> = None;
    let mut user_warning: Option<String> = None;

    // 1. Fetch AWS Managed Account Notifications (AWS Health, Billing, Account, Security)
    let mut next_token: Option<String> = None;
    for _ in 0..3 {
        let mut req = global_client
            .list_managed_notification_events()
            .locale(LocaleCode::EnUs)
            .max_results(limit);
        if let Some(ref tok) = next_token {
            req = req.next_token(tok);
        }
        match req.send().await {
            Ok(resp) => {
                for ev in resp.managed_notification_events() {
                    let arn = ev.arn().to_string();
                    if !seen_arns.insert(arn.clone()) {
                        continue;
                    }
                    let summary = ev.notification_event();
                    let meta = summary.and_then(|s| s.source_event_metadata());
                    let headline = summary
                        .and_then(|s| s.message_components())
                        .map(|mc| mc.headline().to_string())
                        .unwrap_or_else(|| "AWS Account Notification".to_string());
                    let source = meta
                        .map(|m| m.source().to_string())
                        .unwrap_or_else(|| "aws.notifications".to_string());
                    let event_type = meta
                        .map(|m| m.event_type().to_string())
                        .unwrap_or_default();
                    let event_origin_region = meta
                        .and_then(|m| m.event_origin_region())
                        .map(|r| r.to_string())
                        .unwrap_or_else(|| "global".to_string());
                    let event_status = summary
                        .map(|s| s.event_status().as_str().to_string())
                        .unwrap_or_else(|| "HEALTHY".to_string());
                    let notification_type = summary
                        .map(|s| s.notification_type().as_str().to_string())
                        .unwrap_or_else(|| "INFORMATIONAL".to_string());
                    let aggregation_event_type = ev
                        .aggregation_event_type()
                        .map(|a| a.as_str().to_string())
                        .unwrap_or_else(|| "NONE".to_string());
                    let event_count = ev
                        .aggregation_summary()
                        .map(|a| a.event_count())
                        .unwrap_or(1);

                    managed_count += 1;
                    notifications.push(NotificationSummaryItemDto {
                        arn,
                        configuration_arn: ev.managed_notification_configuration_arn().to_string(),
                        category: "managed".to_string(),
                        hub_region: "us-east-1".to_string(),
                        related_account: ev.related_account().to_string(),
                        creation_time: format_epoch_secs_iso(ev.creation_time().secs()),
                        headline,
                        source,
                        event_type,
                        event_origin_region,
                        event_status,
                        notification_type,
                        aggregation_event_type,
                        event_count,
                    });
                }
                if notifications.len() >= limit as usize {
                    break;
                }
                match resp.next_token() {
                    Some(tok) if !tok.is_empty() => next_token = Some(tok.to_string()),
                    _ => break,
                }
            }
            Err(e) => {
                managed_warning = Some(format!(
                    "Failed to load AWS managed notifications: {}",
                    format_aws_err(&e)
                ));
                break;
            }
        }
    }

    // 2. Discover Notification Hubs and load custom user notification events (if hubs exist)
    let mut hub_regions: Vec<String> = Vec::new();
    if let Ok(hub_resp) = global_client.list_notification_hubs().max_results(10).send().await {
        let mut hubs: Vec<(i64, String)> = hub_resp
            .notification_hubs()
            .iter()
            .map(|h| (h.creation_time().secs(), h.notification_hub_region().to_string()))
            .collect();
        // Oldest hub region first per AWS recommendation
        hubs.sort_by_key(|(ts, _)| *ts);
        hub_regions = hubs.into_iter().map(|(_, r)| r).collect();
    }

    if let Some(primary_hub) = hub_regions.first().cloned() {
        let hub_cfg = if primary_hub == "us-east-1" {
            us_east_cfg.clone()
        } else {
            build_sdk_config(profile, Some(&primary_hub))
                .await
                .unwrap_or(us_east_cfg.clone())
        };
        let hub_client = NotificationsClient::new(&hub_cfg);

        match hub_client
            .list_notification_events()
            .locale(LocaleCode::EnUs)
            .max_results(limit)
            .send()
            .await
        {
            Ok(resp) => {
                for ev in resp.notification_events() {
                    let arn = ev.arn().to_string();
                    if !seen_arns.insert(arn.clone()) {
                        continue;
                    }
                    let summary = ev.notification_event();
                    let meta = summary.and_then(|s| s.source_event_metadata());
                    let headline = summary
                        .and_then(|s| s.message_components())
                        .map(|mc| mc.headline().to_string())
                        .unwrap_or_else(|| "Notification Event".to_string());
                    let source = meta
                        .map(|m| m.source().to_string())
                        .unwrap_or_else(|| "aws.notifications".to_string());
                    let event_type = meta
                        .map(|m| m.event_type().to_string())
                        .unwrap_or_default();
                    let event_origin_region = meta
                        .and_then(|m| m.event_origin_region())
                        .map(|r| r.to_string())
                        .unwrap_or_else(|| primary_hub.clone());
                    let event_status = summary
                        .map(|s| s.event_status().as_str().to_string())
                        .unwrap_or_else(|| "HEALTHY".to_string());
                    let notification_type = summary
                        .map(|s| s.notification_type().as_str().to_string())
                        .unwrap_or_else(|| "INFORMATIONAL".to_string());
                    let aggregation_event_type = ev
                        .aggregation_event_type()
                        .map(|a| a.as_str().to_string())
                        .unwrap_or_else(|| "NONE".to_string());
                    let event_count = ev
                        .aggregation_summary()
                        .map(|a| a.event_count())
                        .unwrap_or(1);

                    user_count += 1;
                    notifications.push(NotificationSummaryItemDto {
                        arn,
                        configuration_arn: ev.notification_configuration_arn().to_string(),
                        category: "user".to_string(),
                        hub_region: primary_hub.clone(),
                        related_account: ev.related_account().to_string(),
                        creation_time: format_epoch_secs_iso(ev.creation_time().secs()),
                        headline,
                        source,
                        event_type,
                        event_origin_region,
                        event_status,
                        notification_type,
                        aggregation_event_type,
                        event_count,
                    });
                }
            }
            Err(e) => {
                user_warning = Some(format!(
                    "Custom user notifications ({}) unavailable: {}",
                    primary_hub,
                    format_aws_err(&e)
                ));
            }
        }
    }

    // If managed notifications failed AND no events were retrieved, return error directly
    if notifications.is_empty() && managed_warning.is_some() {
        return Err(managed_warning.unwrap());
    }

    notifications.sort_by(|a, b| b.creation_time.cmp(&a.creation_time));

    let unhealthy_count = notifications
        .iter()
        .filter(|n| n.event_status.eq_ignore_ascii_case("UNHEALTHY"))
        .count();
    let alert_count = notifications
        .iter()
        .filter(|n| is_attention_notification(&n.event_status, &n.notification_type))
        .count();

    Ok(NotificationsOverviewDto {
        hub_regions,
        managed_count,
        user_count,
        unhealthy_count,
        alert_count,
        managed_warning,
        user_warning,
        notifications,
    })
}

pub async fn get_notification_detail(
    profile: &str,
    arn: &str,
    category: &str,
    hub_region: Option<&str>,
) -> Result<NotificationDetailDto, String> {
    let clean_arn = arn.trim();
    if clean_arn.is_empty() {
        return Err("Notification ARN is required.".to_string());
    }
    let region = hub_region
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("us-east-1");
    let config = build_sdk_config(profile, Some(region)).await?;
    let client = NotificationsClient::new(&config);

    if category.eq_ignore_ascii_case("user") {
        let resp = client
            .get_notification_event()
            .arn(clean_arn)
            .locale(LocaleCode::EnUs)
            .send()
            .await
            .map_err(|e| {
                format!(
                    "Failed to load notification details: {}",
                    format_aws_err(&e)
                )
            })?;

        let content = resp.content();
        let flat_parts = content
            .map(|c| flatten_text_parts(c.text_parts()))
            .unwrap_or_default();
        let mc = content.and_then(|c| c.message_components());
        let meta = content.and_then(|c| c.source_event_metadata());

        let headline = expand_text_template(mc.and_then(|m| m.headline()).unwrap_or(""), &flat_parts);
        let paragraph_summary = expand_text_template(
            mc.and_then(|m| m.paragraph_summary()).unwrap_or(""),
            &flat_parts,
        );
        let complete_raw = mc
            .and_then(|m| m.complete_description())
            .or_else(|| mc.and_then(|m| m.markup_description()))
            .unwrap_or("");
        let mut complete_description = expand_text_template(complete_raw, &flat_parts);
        if complete_description.trim().is_empty() {
            complete_description = paragraph_summary.clone();
        }

        let dimensions = mc
            .map(|m| {
                m.dimensions()
                    .iter()
                    .map(|d| NotificationDimensionDto {
                        name: d.name().to_string(),
                        value: expand_text_template(d.value(), &flat_parts),
                    })
                    .collect()
            })
            .unwrap_or_default();

        Ok(NotificationDetailDto {
            arn: resp.arn().to_string(),
            configuration_arn: resp.notification_configuration_arn().to_string(),
            category: "user".to_string(),
            creation_time: format_epoch_secs_iso(resp.creation_time().secs()),
            start_time: content
                .and_then(|c| c.start_time())
                .map(|t| format_epoch_secs_iso(t.secs()))
                .unwrap_or_default(),
            end_time: content
                .and_then(|c| c.end_time())
                .map(|t| format_epoch_secs_iso(t.secs()))
                .unwrap_or_default(),
            headline,
            paragraph_summary,
            complete_description,
            source: meta.map(|m| m.source().to_string()).unwrap_or_default(),
            event_type: meta.map(|m| m.event_type().to_string()).unwrap_or_default(),
            event_origin_region: meta
                .and_then(|m| m.event_origin_region())
                .map(|r| r.to_string())
                .unwrap_or_else(|| region.to_string()),
            event_status: content
                .and_then(|c| c.event_status())
                .map(|s| s.as_str().to_string())
                .unwrap_or_else(|| "HEALTHY".to_string()),
            notification_type: content
                .map(|c| c.notification_type().as_str().to_string())
                .unwrap_or_else(|| "INFORMATIONAL".to_string()),
            source_event_detail_url: content
                .and_then(|c| c.source_event_detail_url())
                .unwrap_or("")
                .to_string(),
            source_event_detail_url_display_text: content
                .and_then(|c| c.source_event_detail_url_display_text())
                .unwrap_or("")
                .to_string(),
            dimensions,
        })
    } else {
        let resp = client
            .get_managed_notification_event()
            .arn(clean_arn)
            .locale(LocaleCode::EnUs)
            .send()
            .await
            .map_err(|e| {
                format!(
                    "Failed to load managed notification details: {}",
                    format_aws_err(&e)
                )
            })?;

        let content = resp.content();
        let flat_parts = content
            .map(|c| flatten_text_parts(c.text_parts()))
            .unwrap_or_default();
        let mc = content.and_then(|c| c.message_components());

        let headline = expand_text_template(mc.and_then(|m| m.headline()).unwrap_or(""), &flat_parts);
        let paragraph_summary = expand_text_template(
            mc.and_then(|m| m.paragraph_summary()).unwrap_or(""),
            &flat_parts,
        );
        let complete_raw = mc
            .and_then(|m| m.complete_description())
            .or_else(|| mc.and_then(|m| m.markup_description()))
            .unwrap_or("");
        let mut complete_description = expand_text_template(complete_raw, &flat_parts);
        if complete_description.trim().is_empty() {
            complete_description = paragraph_summary.clone();
        }

        let dimensions: Vec<NotificationDimensionDto> = mc
            .map(|m| {
                m.dimensions()
                    .iter()
                    .map(|d| NotificationDimensionDto {
                        name: d.name().to_string(),
                        value: expand_text_template(d.value(), &flat_parts),
                    })
                    .collect()
            })
            .unwrap_or_default();

        let dim_val = |needle: &str| -> String {
            dimensions
                .iter()
                .find(|d| d.name.eq_ignore_ascii_case(needle))
                .map(|d| d.value.clone())
                .unwrap_or_default()
        };

        Ok(NotificationDetailDto {
            arn: resp.arn().to_string(),
            configuration_arn: resp.managed_notification_configuration_arn().to_string(),
            category: "managed".to_string(),
            creation_time: format_epoch_secs_iso(resp.creation_time().secs()),
            start_time: content
                .and_then(|c| c.start_time())
                .map(|t| format_epoch_secs_iso(t.secs()))
                .unwrap_or_default(),
            end_time: content
                .and_then(|c| c.end_time())
                .map(|t| format_epoch_secs_iso(t.secs()))
                .unwrap_or_default(),
            headline,
            paragraph_summary,
            complete_description,
            source: dim_val("Service"),
            event_type: dim_val("Event type code"),
            event_origin_region: {
                let r = dim_val("Event region");
                if r.is_empty() {
                    "global".to_string()
                } else {
                    r
                }
            },
            event_status: content
                .and_then(|c| c.event_status())
                .map(|s| s.as_str().to_string())
                .unwrap_or_else(|| "HEALTHY".to_string()),
            notification_type: content
                .map(|c| c.notification_type().as_str().to_string())
                .unwrap_or_else(|| "INFORMATIONAL".to_string()),
            source_event_detail_url: content
                .and_then(|c| c.source_event_detail_url())
                .unwrap_or("")
                .to_string(),
            source_event_detail_url_display_text: content
                .and_then(|c| c.source_event_detail_url_display_text())
                .unwrap_or("")
                .to_string(),
            dimensions,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expand_text_template_replaces_known_tokens_and_preserves_unknown() {
        let mut parts = HashMap::new();
        parts.insert("service".to_string(), "AWS Lambda".to_string());
        parts.insert("date".to_string(), "May 30, 2027".to_string());
        assert_eq!(
            expand_text_template("Upgrade {{service}} before {{ date }} ({{unknown}}).", &parts),
            "Upgrade AWS Lambda before May 30, 2027 ({{unknown}})."
        );
        assert_eq!(expand_text_template("Plain text only", &parts), "Plain text only");
    }

    #[test]
    fn is_attention_notification_flags_unhealthy_alerts_and_warnings() {
        assert!(is_attention_notification("UNHEALTHY", "INFORMATIONAL"));
        assert!(is_attention_notification("HEALTHY", "ALERT"));
        assert!(is_attention_notification("HEALTHY", "WARNING"));
        assert!(!is_attention_notification("HEALTHY", "ANNOUNCEMENT"));
        assert!(!is_attention_notification("HEALTHY", "INFORMATIONAL"));
    }
}
