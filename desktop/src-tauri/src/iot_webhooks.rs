use crate::aws_client::{build_sdk_config, format_aws_err};
use crate::iam::{revoke_bucket_iam_user, IamAccessKeyMetaDto};
use aws_sdk_apigateway::types::{
    EndpointConfiguration, EndpointType, IntegrationType, Op, PatchOperation, Resource,
};
use aws_sdk_apigateway::Client as ApiGwClient;
use aws_sdk_iam::types::Tag as IamTag;
use aws_sdk_iam::Client as IamClient;
use aws_sdk_iot::Client as IotClient;
use aws_sdk_sts::Client as StsClient;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const IOT_WEBHOOK_USER_PATH: &str = "/iot-webhook-users/";
pub const IOT_WEBHOOK_ROLE_PATH: &str = "/iot-webhook-roles/";
pub const IOT_WEBHOOK_API_NAME: &str = "pos420-webhooks";
pub const IOT_WEBHOOK_STAGE_NAME: &str = "v1";
pub const IOT_WEBHOOK_TOPIC_PREFIX: &str = "pos420/webhooks";
pub const IOT_WEBHOOK_MODEL_NAME: &str = "SumUpWebhookPayload";
pub const IOT_WEBHOOK_VALIDATOR_NAME: &str = "ValidateWebhookBody";
pub const IOT_WEBHOOK_PUBLISH_POLICY_NAME: &str = "Pos420IotWebhookPublish";
pub const IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME: &str = "Pos420IotWebhookSubscribe";
pub const DEFAULT_STAGE_RATE_LIMIT: f64 = 50.0;
pub const DEFAULT_STAGE_BURST_LIMIT: i32 = 100;

const SUMUP_WEBHOOK_VTL_TEMPLATE: &str = r#"{
  "id": "$util.escapeJavaScript($input.path('$.id'))",
  "event_type": "$util.escapeJavaScript($input.path('$.event_type'))",
  "received_at": $context.requestTimeEpoch,
  "payload": {
    "client_transaction_id": "$util.escapeJavaScript($input.path('$.payload.client_transaction_id'))",
    "merchant_code": "$util.escapeJavaScript($input.path('$.payload.merchant_code'))",
    "status": "$util.escapeJavaScript($input.path('$.payload.status'))"
  }
}"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IotSecurityWarningDto {
    pub id: String,
    pub kind: String,
    pub resource_name: String,
    pub resource_id: String,
    pub severity: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IotWebhookChannelDto {
    pub channel_id: String,
    pub channel_resource_id: String,
    pub secret_resource_id: String,
    pub hook_secret: String,
    pub webhook_url: String,
    pub iot_endpoint: String,
    pub iot_topic: String,
    pub client_prefix: String,
    pub region: String,
    pub key_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IotWebhookOverviewDto {
    pub region: String,
    pub account_id: String,
    pub iot_endpoint: String,
    pub relay_api_id: Option<String>,
    pub relay_api_name: String,
    pub stage_name: String,
    pub stage_rate_limit: f64,
    pub stage_burst_limit: i32,
    pub execution_role_arn: Option<String>,
    pub channels: Vec<IotWebhookChannelDto>,
    pub security_warnings: Vec<IotSecurityWarningDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IotDeviceKeyUserDto {
    pub channel_id: String,
    pub user_name: String,
    pub region: String,
    pub iot_endpoint: String,
    pub iot_topic: String,
    pub client_prefix: String,
    pub webhook_url: String,
    pub policy_name: String,
    pub created_at: String,
    pub last_used_at: String,
    pub access_keys: Vec<IamAccessKeyMetaDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedIotDeviceKeyDto {
    pub channel_id: String,
    pub user_name: String,
    pub region: String,
    pub webhook_url: String,
    pub iot_endpoint: String,
    pub iot_topic: String,
    pub client_prefix: String,
    pub access_key_id: String,
    pub secret_access_key: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateIotChannelResultDto {
    pub channel: IotWebhookChannelDto,
    pub device_key: Option<CreatedIotDeviceKeyDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookTestInput {
    pub webhook_url: String,
    pub merchant_code: Option<String>,
    pub client_transaction_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookTestResultDto {
    pub ok: bool,
    pub status_code: u16,
    pub latency_ms: u64,
    pub client_transaction_id: String,
    pub response_body: String,
}

pub fn validate_iot_channel_id(raw: &str) -> Result<String, String> {
    let cleaned = raw.trim().to_ascii_lowercase();
    if cleaned.is_empty() {
        return Err("Channel ID cannot be empty.".to_string());
    }
    if cleaned.len() < 2 || cleaned.len() > 32 {
        return Err("Channel ID must be between 2 and 32 characters.".to_string());
    }
    let bytes = cleaned.as_bytes();
    let first_last_ok = bytes[0].is_ascii_alphanumeric()
        && bytes[bytes.len() - 1].is_ascii_alphanumeric()
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-');
    if !first_last_ok {
        return Err(
            "Channel ID may only contain lowercase letters, digits, and internal hyphens (e.g. \"berlin-mitte\" or \"mk10cl2a\")."
                .to_string(),
        );
    }
    Ok(cleaned)
}

fn validate_iam_username(user_name: &str) -> Result<String, String> {
    let trimmed = user_name.trim();
    if trimmed.is_empty() {
        return Err("IAM username cannot be empty.".to_string());
    }
    if trimmed.len() > 64 {
        return Err("IAM username must be 64 characters or fewer.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '=' | ',' | '.' | '@' | '_' | '-'))
    {
        return Err(
            "IAM username may only contain letters, digits, and +=,.@_- characters.".to_string(),
        );
    }
    Ok(trimmed.to_string())
}

fn generate_webhook_secret() -> Result<String, String> {
    let mut buf = [0u8; 24];
    getrandom::fill(&mut buf).map_err(|e| format!("CSPRNG error: {}", e))?;
    let mut hex = String::with_capacity(51);
    hex.push_str("wh_");
    for b in buf {
        hex.push_str(&format!("{:02x}", b));
    }
    Ok(hex)
}

fn sumup_webhook_json_schema() -> String {
    json!({
        "$schema": "http://json-schema.org/draft-04/schema#",
        "title": "SumUpWebhookPayload",
        "type": "object",
        "required": ["event_type", "payload"],
        "properties": {
            "id": { "type": "string", "maxLength": 128 },
            "event_type": {
                "type": "string",
                "enum": ["solo.transaction.updated"]
            },
            "payload": {
                "type": "object",
                "required": ["client_transaction_id"],
                "properties": {
                    "client_transaction_id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 128
                    },
                    "merchant_code": { "type": "string", "maxLength": 32 },
                    "status": { "type": "string", "maxLength": 32 }
                }
            }
        }
    })
    .to_string()
}

fn execution_role_name(region: &str) -> String {
    let clean = region.trim().to_ascii_lowercase();
    let name = format!("pos420-apigw-iot-{}", clean);
    name.chars().take(64).collect()
}

fn build_topic(channel_id: &str) -> String {
    format!("{}/{}", IOT_WEBHOOK_TOPIC_PREFIX, channel_id)
}

fn build_client_prefix(channel_id: &str) -> String {
    format!("pos-{}", channel_id)
}

fn build_webhook_url(api_id: &str, region: &str, channel_id: &str, hook_secret: &str) -> String {
    format!(
        "https://{}.execute-api.{}.amazonaws.com/{}/hooks/{}/{}",
        api_id, region, IOT_WEBHOOK_STAGE_NAME, channel_id, hook_secret
    )
}

fn build_publish_role_trust_policy() -> String {
    json!({
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": { "Service": "apigateway.amazonaws.com" },
                "Action": "sts:AssumeRole"
            }
        ]
    })
    .to_string()
}

fn build_publish_role_policy(region: &str, account_id: &str) -> String {
    json!({
        "Version": "2012-10-17",
        "Statement": [
            {
                "Sid": IOT_WEBHOOK_PUBLISH_POLICY_NAME,
                "Effect": "Allow",
                "Action": ["iot:Publish"],
                "Resource": format!("arn:aws:iot:{}:{}:topic/{}/*", region, account_id, IOT_WEBHOOK_TOPIC_PREFIX)
            }
        ]
    })
    .to_string()
}

fn build_subscribe_user_policy(region: &str, account_id: &str, channel_id: &str) -> String {
    let topic = build_topic(channel_id);
    let prefix = build_client_prefix(channel_id);
    json!({
        "Version": "2012-10-17",
        "Statement": [
            {
                "Sid": "ConnectScopedPosTerminals",
                "Effect": "Allow",
                "Action": ["iot:Connect"],
                "Resource": format!("arn:aws:iot:{}:{}:client/{}-*", region, account_id, prefix)
            },
            {
                "Sid": "SubscribeScopedChannelTopic",
                "Effect": "Allow",
                "Action": ["iot:Subscribe"],
                "Resource": format!("arn:aws:iot:{}:{}:topicfilter/{}", region, account_id, topic)
            },
            {
                "Sid": "ReceiveScopedChannelMessages",
                "Effect": "Allow",
                "Action": ["iot:Receive"],
                "Resource": format!("arn:aws:iot:{}:{}:topic/{}", region, account_id, topic)
            }
        ]
    })
    .to_string()
}

fn is_wildcard_iot_policy_doc(raw: &str) -> bool {
    let Ok(parsed) = serde_json::from_str::<Value>(raw) else {
        return false;
    };
    let statements: Vec<&Value> = match parsed.get("Statement") {
        Some(Value::Array(arr)) => arr.iter().collect(),
        Some(obj @ Value::Object(_)) => vec![obj],
        _ => vec![],
    };

    statements.into_iter().any(|stmt| {
        if stmt.get("Effect").and_then(|v| v.as_str()) != Some("Allow") {
            return false;
        }
        let has_wild_action = match stmt.get("Action") {
            Some(Value::String(s)) => s == "*" || s == "iot:*",
            Some(Value::Array(arr)) => arr
                .iter()
                .filter_map(|v| v.as_str())
                .any(|s| s == "*" || s == "iot:*"),
            _ => false,
        };
        let has_wild_resource = match stmt.get("Resource") {
            Some(Value::String(s)) => s == "*",
            Some(Value::Array(arr)) => arr.iter().filter_map(|v| v.as_str()).any(|s| s == "*"),
            _ => false,
        };
        has_wild_action && has_wild_resource
    })
}

async fn resolve_region_and_clients(
    profile_name: &str,
) -> Result<(String, ApiGwClient, IotClient, StsClient, IamClient), String> {
    let regional_cfg = build_sdk_config(profile_name, None).await?;
    let region = regional_cfg
        .region()
        .map(|r| r.as_ref().to_string())
        .unwrap_or_else(|| "eu-central-1".to_string());
    let iam_cfg = build_sdk_config(profile_name, Some("us-east-1")).await?;
    Ok((
        region,
        ApiGwClient::new(&regional_cfg),
        IotClient::new(&regional_cfg),
        StsClient::new(&regional_cfg),
        IamClient::new(&iam_cfg),
    ))
}

async fn list_all_resources(apigw: &ApiGwClient, rest_api_id: &str) -> Result<Vec<Resource>, String> {
    let mut items = Vec::new();
    let mut position: Option<String> = None;
    loop {
        let mut req = apigw
            .get_resources()
            .rest_api_id(rest_api_id)
            .embed("methods")
            .limit(500);
        if let Some(pos) = position {
            req = req.position(pos);
        }
        let resp = req.send().await.map_err(|e| format_aws_err(&e))?;
        items.extend(resp.items().iter().cloned());
        if let Some(next_pos) = resp.position() {
            position = Some(next_pos.to_string());
        } else {
            break;
        }
    }
    Ok(items)
}

async fn list_all_managed_iot_users(
    iam: &IamClient,
) -> Result<Vec<aws_sdk_iam::types::User>, String> {
    let mut users = Vec::new();
    let mut marker: Option<String> = None;
    loop {
        let mut req = iam.list_users().path_prefix(IOT_WEBHOOK_USER_PATH);
        if let Some(m) = marker {
            req = req.marker(m);
        }
        let resp = req.send().await.map_err(|e| format_aws_err(&e))?;
        users.extend(resp.users().iter().cloned());
        if resp.is_truncated() {
            marker = resp.marker().map(|s| s.to_string());
        } else {
            break;
        }
    }
    Ok(users)
}

async fn count_keys_by_channel(iam: &IamClient, region: &str) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    let Ok(users) = list_all_managed_iot_users(iam).await else {
        return counts;
    };
    for u in users {
        let user_name = u.user_name();
        let Ok(tags_resp) = iam.list_user_tags().user_name(user_name).send().await else {
            continue;
        };
        let mut ch = String::new();
        let mut reg = region.to_string();
        for t in tags_resp.tags() {
            if t.key() == "IotChannel" {
                ch = t.value().trim().to_ascii_lowercase();
            } else if t.key() == "IotRegion" && !t.value().trim().is_empty() {
                reg = t.value().trim().to_string();
            }
        }
        if !ch.is_empty() && reg == region {
            *counts.entry(ch).or_insert(0) += 1;
        }
    }
    counts
}

fn extract_channels_from_resources(
    api_id: &str,
    region: &str,
    iot_endpoint: &str,
    resources: &[Resource],
    key_counts: &HashMap<String, usize>,
) -> Vec<IotWebhookChannelDto> {
    let Some(root) = resources.iter().find(|r| r.path() == Some("/")) else {
        return vec![];
    };
    let Some(root_id) = root.id() else {
        return vec![];
    };
    let Some(hooks_parent) = resources
        .iter()
        .find(|r| r.parent_id() == Some(root_id) && r.path_part() == Some("hooks"))
    else {
        return vec![];
    };
    let Some(hooks_id) = hooks_parent.id() else {
        return vec![];
    };

    let mut channels = Vec::new();
    for ch_res in resources.iter().filter(|r| r.parent_id() == Some(hooks_id)) {
        let (Some(ch_res_id), Some(channel_id)) = (ch_res.id(), ch_res.path_part()) else {
            continue;
        };
        let Some(secret_res) = resources.iter().find(|r| {
            r.parent_id() == Some(ch_res_id)
                && r.path_part().is_some()
                && r.resource_methods()
                    .map(|m| m.contains_key("POST"))
                    .unwrap_or(false)
        }) else {
            continue;
        };
        let (Some(secret_res_id), Some(hook_secret)) = (secret_res.id(), secret_res.path_part())
        else {
            continue;
        };
        channels.push(IotWebhookChannelDto {
            channel_id: channel_id.to_string(),
            channel_resource_id: ch_res_id.to_string(),
            secret_resource_id: secret_res_id.to_string(),
            hook_secret: hook_secret.to_string(),
            webhook_url: build_webhook_url(api_id, region, channel_id, hook_secret),
            iot_endpoint: iot_endpoint.to_string(),
            iot_topic: build_topic(channel_id),
            client_prefix: build_client_prefix(channel_id),
            region: region.to_string(),
            key_count: *key_counts.get(channel_id).unwrap_or(&0),
        });
    }

    channels.sort_by(|a, b| a.channel_id.cmp(&b.channel_id));
    channels
}

pub async fn get_iot_webhook_overview(profile_name: &str) -> Result<IotWebhookOverviewDto, String> {
    let (region, apigw, iot, sts, iam) = resolve_region_and_clients(profile_name).await?;

    let caller = sts
        .get_caller_identity()
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let account_id = caller.account().unwrap_or("").to_string();

    let endpoint_resp = iot
        .describe_endpoint()
        .endpoint_type("iot:Data-ATS")
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let iot_endpoint = endpoint_resp.endpoint_address().unwrap_or("").to_string();

    let apis_resp = apigw
        .get_rest_apis()
        .limit(500)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let all_apis = apis_resp.items();

    let key_counts = count_keys_by_channel(&iam, &region).await;

    let role_name = execution_role_name(&region);
    let execution_role_arn = iam
        .get_role()
        .role_name(&role_name)
        .send()
        .await
        .ok()
        .and_then(|r| r.role().map(|role| role.arn().to_string()));

    let relay_api = all_apis
        .iter()
        .find(|a| a.name() == Some(IOT_WEBHOOK_API_NAME));

    let mut channels = Vec::new();
    let mut stage_rate_limit = DEFAULT_STAGE_RATE_LIMIT;
    let mut stage_burst_limit = DEFAULT_STAGE_BURST_LIMIT;
    let relay_api_id = relay_api.and_then(|a| a.id().map(|s| s.to_string()));

    if let Some(ref api_id) = relay_api_id {
        let resources = list_all_resources(&apigw, api_id).await?;
        channels =
            extract_channels_from_resources(api_id, &region, &iot_endpoint, &resources, &key_counts);

        if let Ok(stages_resp) = apigw.get_stages().rest_api_id(api_id).send().await {
            if let Some(stage) = stages_resp
                .item()
                .iter()
                .find(|s| s.stage_name() == Some(IOT_WEBHOOK_STAGE_NAME))
            {
                if let Some(ms) = stage.method_settings().and_then(|m| m.get("*/*")) {
                    if ms.throttling_rate_limit() > 0.0 {
                        stage_rate_limit = ms.throttling_rate_limit();
                    }
                    if ms.throttling_burst_limit() > 0 {
                        stage_burst_limit = ms.throttling_burst_limit();
                    }
                }
            }
        }
    }

    let mut security_warnings = Vec::new();

    if let Ok(policies_resp) = iot.list_policies().page_size(100).send().await {
        for pol in policies_resp.policies() {
            let Some(pol_name) = pol.policy_name() else {
                continue;
            };
            if let Ok(detail) = iot.get_policy().policy_name(pol_name).send().await {
                if let Some(doc) = detail.policy_document() {
                    if is_wildcard_iot_policy_doc(doc) {
                        security_warnings.push(IotSecurityWarningDto {
                            id: format!("policy:{}", pol_name),
                            kind: "wildcard-iot-policy".to_string(),
                            resource_name: pol_name.to_string(),
                            resource_id: pol_name.to_string(),
                            severity: "high".to_string(),
                            detail: format!(
                                "IoT Policy \"{}\" grants wildcard Action \"*\" on Resource \"*\" (allows any device cert to publish/subscribe to all topics).",
                                pol_name
                            ),
                        });
                    }
                }
            }
        }
    }

    for api_item in all_apis {
        let Some(api_id) = api_item.id() else {
            continue;
        };
        if api_item.name() == Some(IOT_WEBHOOK_API_NAME) {
            continue;
        }
        if let Ok(resources) = list_all_resources(&apigw, api_id).await {
            let has_unvalidated = resources.iter().any(|res| {
                res.resource_methods()
                    .map(|methods| {
                        methods.values().any(|m| {
                            let uri = m
                                .method_integration()
                                .and_then(|i| i.uri())
                                .unwrap_or("");
                            uri.contains(".iotdata:") && m.request_validator_id().is_none()
                        })
                    })
                    .unwrap_or(false)
            });
            if has_unvalidated {
                let api_label = api_item.name().unwrap_or(api_id);
                security_warnings.push(IotSecurityWarningDto {
                    id: format!("apigw:{}", api_id),
                    kind: "unvalidated-legacy-api".to_string(),
                    resource_name: format!("{} ({})", api_label, api_id),
                    resource_id: api_id.to_string(),
                    severity: "medium".to_string(),
                    detail: format!(
                        "Legacy REST API \"{}\" ({}) forwards unvalidated public POST bodies directly to AWS IoT Core without schema validation or capability tokens.",
                        api_label, api_id
                    ),
                });
            }
        }
    }

    Ok(IotWebhookOverviewDto {
        region,
        account_id,
        iot_endpoint,
        relay_api_id,
        relay_api_name: IOT_WEBHOOK_API_NAME.to_string(),
        stage_name: IOT_WEBHOOK_STAGE_NAME.to_string(),
        stage_rate_limit,
        stage_burst_limit,
        execution_role_arn,
        channels,
        security_warnings,
    })
}

async fn ensure_execution_role(
    iam: &IamClient,
    region: &str,
    account_id: &str,
) -> Result<String, String> {
    let role_name = execution_role_name(region);
    let mut role_arn: Option<String> = None;
    let mut newly_created = false;

    if let Ok(existing) = iam.get_role().role_name(&role_name).send().await {
        role_arn = existing.role().map(|r| r.arn().to_string());
    }

    if role_arn.is_none() {
        let tag_managed = IamTag::builder()
            .key("ManagedBy")
            .value("awsmanager")
            .build()
            .map_err(|e| e.to_string())?;
        let tag_purpose = IamTag::builder()
            .key("Purpose")
            .value("pos420-webhooks")
            .build()
            .map_err(|e| e.to_string())?;
        let tag_region = IamTag::builder()
            .key("IotRegion")
            .value(region)
            .build()
            .map_err(|e| e.to_string())?;

        let created = iam
            .create_role()
            .path(IOT_WEBHOOK_ROLE_PATH)
            .role_name(&role_name)
            .description(format!(
                "API Gateway to AWS IoT Core webhook publisher role ({})",
                region
            ))
            .assume_role_policy_document(build_publish_role_trust_policy())
            .tags(tag_managed)
            .tags(tag_purpose)
            .tags(tag_region)
            .send()
            .await
            .map_err(|e| format_aws_err(&e))?;

        role_arn = created.role().map(|r| r.arn().to_string());
        newly_created = true;
    }

    iam.put_role_policy()
        .role_name(&role_name)
        .policy_name(IOT_WEBHOOK_PUBLISH_POLICY_NAME)
        .policy_document(build_publish_role_policy(region, account_id))
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    if newly_created {
        tokio::time::sleep(Duration::from_secs(6)).await;
    }

    role_arn.ok_or_else(|| "Failed to resolve execution role ARN.".to_string())
}

async fn ensure_relay_rest_api(
    apigw: &ApiGwClient,
) -> Result<(String, String, String), String> {
    let apis_resp = apigw
        .get_rest_apis()
        .limit(500)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    let rest_api_id = if let Some(existing) = apis_resp
        .items()
        .iter()
        .find(|a| a.name() == Some(IOT_WEBHOOK_API_NAME))
        .and_then(|a| a.id())
    {
        existing.to_string()
    } else {
        let endpoint_cfg = EndpointConfiguration::builder()
            .types(EndpointType::Regional)
            .build();
        let created = apigw
            .create_rest_api()
            .name(IOT_WEBHOOK_API_NAME)
            .description("Enterprise zero-Lambda SumUp webhook to AWS IoT Core MQTT relay (Pos420)")
            .endpoint_configuration(endpoint_cfg)
            .tags("ManagedBy", "awsmanager")
            .tags("Purpose", "pos420-webhooks")
            .send()
            .await
            .map_err(|e| format_aws_err(&e))?;
        created
            .id()
            .ok_or_else(|| "API Gateway did not return a REST API ID.".to_string())?
            .to_string()
    };

    let resources = list_all_resources(apigw, &rest_api_id).await?;
    let root_id = resources
        .iter()
        .find(|r| r.path() == Some("/"))
        .and_then(|r| r.id())
        .ok_or_else(|| "Could not locate API Gateway root resource (/).".to_string())?
        .to_string();

    let hooks_resource_id = if let Some(hooks_id) = resources
        .iter()
        .find(|r| r.parent_id() == Some(root_id.as_str()) && r.path_part() == Some("hooks"))
        .and_then(|r| r.id())
    {
        hooks_id.to_string()
    } else {
        let created_hooks = apigw
            .create_resource()
            .rest_api_id(&rest_api_id)
            .parent_id(&root_id)
            .path_part("hooks")
            .send()
            .await
            .map_err(|e| format_aws_err(&e))?;
        created_hooks
            .id()
            .ok_or_else(|| "Failed to create /hooks resource.".to_string())?
            .to_string()
    };

    let models_resp = apigw
        .get_models()
        .rest_api_id(&rest_api_id)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let has_model = models_resp
        .items()
        .iter()
        .any(|m| m.name() == Some(IOT_WEBHOOK_MODEL_NAME));
    if !has_model {
        apigw
            .create_model()
            .rest_api_id(&rest_api_id)
            .name(IOT_WEBHOOK_MODEL_NAME)
            .content_type("application/json")
            .description("Strict schema for SumUp solo.transaction.updated webhooks")
            .schema(sumup_webhook_json_schema())
            .send()
            .await
            .map_err(|e| format_aws_err(&e))?;
    }

    let validators_resp = apigw
        .get_request_validators()
        .rest_api_id(&rest_api_id)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let validator_id = if let Some(vid) = validators_resp
        .items()
        .iter()
        .find(|v| v.name() == Some(IOT_WEBHOOK_VALIDATOR_NAME))
        .and_then(|v| v.id())
    {
        vid.to_string()
    } else {
        let created_val = apigw
            .create_request_validator()
            .rest_api_id(&rest_api_id)
            .name(IOT_WEBHOOK_VALIDATOR_NAME)
            .validate_request_body(true)
            .validate_request_parameters(false)
            .send()
            .await
            .map_err(|e| format_aws_err(&e))?;
        created_val
            .id()
            .ok_or_else(|| "Failed to create Request Validator.".to_string())?
            .to_string()
    };

    Ok((rest_api_id, hooks_resource_id, validator_id))
}

#[allow(clippy::too_many_arguments)]
async fn attach_validated_iot_post_method(
    apigw: &ApiGwClient,
    rest_api_id: &str,
    secret_resource_id: &str,
    validator_id: &str,
    region: &str,
    iot_endpoint: &str,
    channel_id: &str,
    role_arn: &str,
) -> Result<(), String> {
    apigw
        .put_method()
        .rest_api_id(rest_api_id)
        .resource_id(secret_resource_id)
        .http_method("POST")
        .authorization_type("NONE")
        .api_key_required(false)
        .request_validator_id(validator_id)
        .request_models("application/json", IOT_WEBHOOK_MODEL_NAME)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    apigw
        .put_method_response()
        .rest_api_id(rest_api_id)
        .resource_id(secret_resource_id)
        .http_method("POST")
        .status_code("200")
        .response_models("application/json", "Empty")
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    let iot_subdomain = iot_endpoint.split('.').next().unwrap_or("");
    let topic = build_topic(channel_id);
    let integration_uri = format!(
        "arn:aws:apigateway:{}:{}.iotdata:path/topics/{}",
        region, iot_subdomain, topic
    );

    let mut last_err: Option<String> = None;
    for attempt in 1..=4 {
        match apigw
            .put_integration()
            .rest_api_id(rest_api_id)
            .resource_id(secret_resource_id)
            .http_method("POST")
            .r#type(IntegrationType::Aws)
            .integration_http_method("POST")
            .uri(&integration_uri)
            .credentials(role_arn)
            .passthrough_behavior("NEVER")
            .timeout_in_millis(10_000)
            .request_parameters("integration.request.querystring.qos", "'1'")
            .request_templates("application/json", SUMUP_WEBHOOK_VTL_TEMPLATE)
            .send()
            .await
        {
            Ok(_) => {
                last_err = None;
                break;
            }
            Err(e) => {
                let msg = format_aws_err(&e);
                if attempt < 4 && msg.to_ascii_lowercase().contains("role") {
                    last_err = Some(msg);
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    continue;
                }
                return Err(msg);
            }
        }
    }
    if let Some(err) = last_err {
        return Err(err);
    }

    apigw
        .put_integration_response()
        .rest_api_id(rest_api_id)
        .resource_id(secret_resource_id)
        .http_method("POST")
        .status_code("200")
        .selection_pattern("")
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    Ok(())
}

async fn deploy_and_throttle_stage(
    apigw: &ApiGwClient,
    rest_api_id: &str,
    description: &str,
    apply_default_throttling: bool,
) -> Result<(), String> {
    apigw
        .create_deployment()
        .rest_api_id(rest_api_id)
        .stage_name(IOT_WEBHOOK_STAGE_NAME)
        .description(description)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    if apply_default_throttling {
        let rate_patch = PatchOperation::builder()
            .op(Op::Replace)
            .path("/*/*/throttling/rateLimit")
            .value(DEFAULT_STAGE_RATE_LIMIT.to_string())
            .build();
        let burst_patch = PatchOperation::builder()
            .op(Op::Replace)
            .path("/*/*/throttling/burstLimit")
            .value(DEFAULT_STAGE_BURST_LIMIT.to_string())
            .build();
        apigw
            .update_stage()
            .rest_api_id(rest_api_id)
            .stage_name(IOT_WEBHOOK_STAGE_NAME)
            .patch_operations(rate_patch)
            .patch_operations(burst_patch)
            .send()
            .await
            .map_err(|e| format_aws_err(&e))?;
    }

    Ok(())
}

pub async fn create_iot_webhook_channel(
    profile_name: &str,
    channel_id_input: &str,
    create_initial_key: bool,
    custom_user_name: &str,
) -> Result<CreateIotChannelResultDto, String> {
    let channel_id = validate_iot_channel_id(channel_id_input)?;
    let (region, apigw, iot, sts, iam) = resolve_region_and_clients(profile_name).await?;

    let caller = sts
        .get_caller_identity()
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let account_id = caller.account().unwrap_or("").to_string();

    let endpoint_resp = iot
        .describe_endpoint()
        .endpoint_type("iot:Data-ATS")
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let iot_endpoint = endpoint_resp.endpoint_address().unwrap_or("").to_string();
    if iot_endpoint.is_empty() {
        return Err(format!(
            "Could not resolve AWS IoT Data-ATS endpoint in {}.",
            region
        ));
    }

    let role_arn = ensure_execution_role(&iam, &region, &account_id).await?;
    let (rest_api_id, hooks_resource_id, validator_id) = ensure_relay_rest_api(&apigw).await?;

    let existing_resources = list_all_resources(&apigw, &rest_api_id).await?;
    if existing_resources.iter().any(|r| {
        r.parent_id() == Some(hooks_resource_id.as_str())
            && r.path_part() == Some(channel_id.as_str())
    }) {
        return Err(format!(
            "Webhook channel \"{}\" already exists in {}.",
            channel_id, region
        ));
    }

    let stage_exists = apigw
        .get_stages()
        .rest_api_id(&rest_api_id)
        .send()
        .await
        .map(|s| {
            s.item()
                .iter()
                .any(|st| st.stage_name() == Some(IOT_WEBHOOK_STAGE_NAME))
        })
        .unwrap_or(false);

    let channel_res = apigw
        .create_resource()
        .rest_api_id(&rest_api_id)
        .parent_id(&hooks_resource_id)
        .path_part(&channel_id)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let channel_res_id = channel_res
        .id()
        .ok_or_else(|| "Failed to create channel resource.".to_string())?
        .to_string();

    let hook_secret = generate_webhook_secret()?;
    let secret_res = apigw
        .create_resource()
        .rest_api_id(&rest_api_id)
        .parent_id(&channel_res_id)
        .path_part(&hook_secret)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let secret_res_id = secret_res
        .id()
        .ok_or_else(|| "Failed to create secret token resource.".to_string())?
        .to_string();

    attach_validated_iot_post_method(
        &apigw,
        &rest_api_id,
        &secret_res_id,
        &validator_id,
        &region,
        &iot_endpoint,
        &channel_id,
        &role_arn,
    )
    .await?;

    deploy_and_throttle_stage(
        &apigw,
        &rest_api_id,
        &format!("Create webhook channel {}", channel_id),
        !stage_exists,
    )
    .await?;

    let device_key = if create_initial_key {
        Some(create_iot_device_key(profile_name, &channel_id, custom_user_name).await?)
    } else {
        None
    };

    let channel = IotWebhookChannelDto {
        channel_id: channel_id.clone(),
        channel_resource_id: channel_res_id,
        secret_resource_id: secret_res_id,
        hook_secret: hook_secret.clone(),
        webhook_url: build_webhook_url(&rest_api_id, &region, &channel_id, &hook_secret),
        iot_endpoint,
        iot_topic: build_topic(&channel_id),
        client_prefix: build_client_prefix(&channel_id),
        region,
        key_count: if device_key.is_some() { 1 } else { 0 },
    };

    Ok(CreateIotChannelResultDto {
        channel,
        device_key,
    })
}

pub async fn rotate_iot_webhook_secret(
    profile_name: &str,
    channel_id_input: &str,
) -> Result<IotWebhookChannelDto, String> {
    let channel_id = validate_iot_channel_id(channel_id_input)?;
    let (region, apigw, iot, sts, iam) = resolve_region_and_clients(profile_name).await?;

    let caller = sts
        .get_caller_identity()
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let account_id = caller.account().unwrap_or("").to_string();

    let endpoint_resp = iot
        .describe_endpoint()
        .endpoint_type("iot:Data-ATS")
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let iot_endpoint = endpoint_resp.endpoint_address().unwrap_or("").to_string();

    let role_arn = ensure_execution_role(&iam, &region, &account_id).await?;
    let (rest_api_id, hooks_resource_id, validator_id) = ensure_relay_rest_api(&apigw).await?;

    let resources = list_all_resources(&apigw, &rest_api_id).await?;
    let channel_res_id = resources
        .iter()
        .find(|r| {
            r.parent_id() == Some(hooks_resource_id.as_str())
                && r.path_part() == Some(channel_id.as_str())
        })
        .and_then(|r| r.id())
        .ok_or_else(|| format!("Webhook channel \"{}\" was not found.", channel_id))?
        .to_string();

    for old in resources
        .iter()
        .filter(|r| r.parent_id() == Some(channel_res_id.as_str()))
    {
        if let Some(old_id) = old.id() {
            apigw
                .delete_resource()
                .rest_api_id(&rest_api_id)
                .resource_id(old_id)
                .send()
                .await
                .map_err(|e| format_aws_err(&e))?;
        }
    }

    let hook_secret = generate_webhook_secret()?;
    let secret_res = apigw
        .create_resource()
        .rest_api_id(&rest_api_id)
        .parent_id(&channel_res_id)
        .path_part(&hook_secret)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let secret_res_id = secret_res
        .id()
        .ok_or_else(|| "Failed to create rotated secret resource.".to_string())?
        .to_string();

    attach_validated_iot_post_method(
        &apigw,
        &rest_api_id,
        &secret_res_id,
        &validator_id,
        &region,
        &iot_endpoint,
        &channel_id,
        &role_arn,
    )
    .await?;

    deploy_and_throttle_stage(
        &apigw,
        &rest_api_id,
        &format!("Rotate webhook secret for {}", channel_id),
        false,
    )
    .await?;

    let key_counts = count_keys_by_channel(&iam, &region).await;

    Ok(IotWebhookChannelDto {
        channel_id: channel_id.clone(),
        channel_resource_id: channel_res_id,
        secret_resource_id: secret_res_id,
        hook_secret: hook_secret.clone(),
        webhook_url: build_webhook_url(&rest_api_id, &region, &channel_id, &hook_secret),
        iot_endpoint,
        iot_topic: build_topic(&channel_id),
        client_prefix: build_client_prefix(&channel_id),
        region,
        key_count: *key_counts.get(&channel_id).unwrap_or(&0),
    })
}

pub async fn delete_iot_webhook_channel(
    profile_name: &str,
    channel_id_input: &str,
) -> Result<(), String> {
    let channel_id = validate_iot_channel_id(channel_id_input)?;
    let (_, apigw, _, _, _) = resolve_region_and_clients(profile_name).await?;

    let keys = list_iot_device_keys(profile_name, &channel_id).await?;
    for k in keys {
        revoke_bucket_iam_user(profile_name, &k.user_name).await?;
    }

    let apis_resp = apigw
        .get_rest_apis()
        .limit(500)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let Some(relay_api_id) = apis_resp
        .items()
        .iter()
        .find(|a| a.name() == Some(IOT_WEBHOOK_API_NAME))
        .and_then(|a| a.id())
    else {
        return Ok(());
    };

    let resources = list_all_resources(&apigw, relay_api_id).await?;
    let root_id = resources
        .iter()
        .find(|r| r.path() == Some("/"))
        .and_then(|r| r.id());
    let hooks_id = resources
        .iter()
        .find(|r| r.parent_id() == root_id && r.path_part() == Some("hooks"))
        .and_then(|r| r.id());

    if let Some(ch_id) = resources
        .iter()
        .find(|r| r.parent_id() == hooks_id && r.path_part() == Some(channel_id.as_str()))
        .and_then(|r| r.id())
    {
        apigw
            .delete_resource()
            .rest_api_id(relay_api_id)
            .resource_id(ch_id)
            .send()
            .await
            .map_err(|e| format_aws_err(&e))?;

        deploy_and_throttle_stage(
            &apigw,
            relay_api_id,
            &format!("Delete webhook channel {}", channel_id),
            false,
        )
        .await?;
    }

    Ok(())
}

pub async fn update_iot_stage_throttling(
    profile_name: &str,
    rate_limit: f64,
    burst_limit: i32,
) -> Result<(), String> {
    if !rate_limit.is_finite() || !(1.0..=10_000.0).contains(&rate_limit) {
        return Err("Rate limit must be between 1 and 10,000 requests/sec.".to_string());
    }
    if !(1..=5_000).contains(&burst_limit) {
        return Err("Burst limit must be between 1 and 5,000 requests.".to_string());
    }

    let (_, apigw, _, _, _) = resolve_region_and_clients(profile_name).await?;
    let apis_resp = apigw
        .get_rest_apis()
        .limit(500)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let relay_api_id = apis_resp
        .items()
        .iter()
        .find(|a| a.name() == Some(IOT_WEBHOOK_API_NAME))
        .and_then(|a| a.id())
        .ok_or_else(|| {
            "Create at least one webhook channel before configuring stage throttling.".to_string()
        })?;

    let rate_patch = PatchOperation::builder()
        .op(Op::Replace)
        .path("/*/*/throttling/rateLimit")
        .value(rate_limit.to_string())
        .build();
    let burst_patch = PatchOperation::builder()
        .op(Op::Replace)
        .path("/*/*/throttling/burstLimit")
        .value(burst_limit.to_string())
        .build();

    apigw
        .update_stage()
        .rest_api_id(relay_api_id)
        .stage_name(IOT_WEBHOOK_STAGE_NAME)
        .patch_operations(rate_patch)
        .patch_operations(burst_patch)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    Ok(())
}

fn sanitize_user_prefix(channel_id: &str) -> String {
    let base = format!("iot-{}", channel_id);
    let truncated: String = base.chars().take(58).collect();
    truncated.trim_end_matches('-').to_string()
}

fn candidate_user_names_for_channel(channel_id: &str) -> Vec<String> {
    let prefix = sanitize_user_prefix(channel_id);
    let mut names = vec![prefix.clone()];
    for i in 2..=8 {
        let suffix = format!("-{}", i);
        let max_prefix = 64usize.saturating_sub(suffix.len());
        let head: String = prefix.chars().take(max_prefix).collect();
        names.push(format!("{}{}", head, suffix));
    }
    names
}

async fn resolve_channel_context(
    profile_name: &str,
    channel_id_input: &str,
) -> Result<(String, String, String, String, String, IamClient), String> {
    let channel_id = validate_iot_channel_id(channel_id_input)?;
    let (region, apigw, iot, sts, iam) = resolve_region_and_clients(profile_name).await?;

    let caller = sts
        .get_caller_identity()
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let account_id = caller.account().unwrap_or("").to_string();

    let endpoint_resp = iot
        .describe_endpoint()
        .endpoint_type("iot:Data-ATS")
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let iot_endpoint = endpoint_resp.endpoint_address().unwrap_or("").to_string();

    let mut webhook_url = String::new();
    let apis_resp = apigw
        .get_rest_apis()
        .limit(500)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    if let Some(api_id) = apis_resp
        .items()
        .iter()
        .find(|a| a.name() == Some(IOT_WEBHOOK_API_NAME))
        .and_then(|a| a.id())
    {
        let resources = list_all_resources(&apigw, api_id).await?;
        let extracted = extract_channels_from_resources(
            api_id,
            &region,
            &iot_endpoint,
            &resources,
            &HashMap::new(),
        );
        if let Some(found) = extracted.into_iter().find(|c| c.channel_id == channel_id) {
            webhook_url = found.webhook_url;
        }
    }

    Ok((
        channel_id,
        region,
        account_id,
        iot_endpoint,
        webhook_url,
        iam,
    ))
}

async fn inspect_candidate_iot_user(
    iam: &IamClient,
    channel_id: &str,
    region: &str,
    iot_endpoint: &str,
    webhook_url: &str,
    user_name: &str,
    created_hint: Option<String>,
) -> Result<Option<IotDeviceKeyUserDto>, String> {
    let tags_resp = match iam.list_user_tags().user_name(user_name).send().await {
        Ok(resp) => resp,
        Err(e) => {
            let formatted = format_aws_err(&e);
            if formatted.contains("NoSuchEntity") || formatted.contains("cannot be found") {
                return Ok(None);
            }
            return Err(formatted);
        }
    };

    let mut tag_channel = None;
    let mut tag_region = None;
    for t in tags_resp.tags() {
        if t.key() == "IotChannel" {
            tag_channel = Some(t.value().trim().to_ascii_lowercase());
        } else if t.key() == "IotRegion" && !t.value().trim().is_empty() {
            tag_region = Some(t.value().trim().to_string());
        }
    }

    if tag_channel.as_deref() != Some(channel_id) {
        return Ok(None);
    }
    if let Some(ref reg) = tag_region {
        if reg != region {
            return Ok(None);
        }
    }

    let keys_resp = iam
        .list_access_keys()
        .user_name(user_name)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    let mut access_keys = Vec::new();
    for k in keys_resp.access_key_metadata() {
        let key_id = k.access_key_id().unwrap_or("").to_string();
        let create_date = k
            .create_date()
            .map(|d| d.to_string().chars().take(16).collect::<String>().replace('T', " "))
            .unwrap_or_else(|| "-".to_string());
        let last_used_date = if !key_id.is_empty() {
            match iam
                .get_access_key_last_used()
                .access_key_id(&key_id)
                .send()
                .await
            {
                Ok(used) => used
                    .access_key_last_used()
                    .and_then(|lu| lu.last_used_date())
                    .map(|d| d.to_string().chars().take(16).collect::<String>().replace('T', " "))
                    .unwrap_or_else(|| "Never".to_string()),
                Err(_) => "-".to_string(),
            }
        } else {
            "Never".to_string()
        };

        access_keys.push(IamAccessKeyMetaDto {
            access_key_id: key_id,
            status: k
                .status()
                .map(|s| s.as_str().to_string())
                .unwrap_or_else(|| "Unknown".to_string()),
            create_date,
            last_used_date,
        });
    }

    let created_at = access_keys
        .first()
        .map(|k| k.create_date.clone())
        .or(created_hint)
        .unwrap_or_else(|| "-".to_string());
    let last_used_at = access_keys
        .first()
        .map(|k| k.last_used_date.clone())
        .unwrap_or_else(|| "Never".to_string());

    Ok(Some(IotDeviceKeyUserDto {
        channel_id: channel_id.to_string(),
        user_name: user_name.to_string(),
        region: region.to_string(),
        iot_endpoint: iot_endpoint.to_string(),
        iot_topic: build_topic(channel_id),
        client_prefix: build_client_prefix(channel_id),
        webhook_url: webhook_url.to_string(),
        policy_name: IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME.to_string(),
        created_at,
        last_used_at,
        access_keys,
    }))
}

pub async fn list_iot_device_keys(
    profile_name: &str,
    channel_id_input: &str,
) -> Result<Vec<IotDeviceKeyUserDto>, String> {
    let (channel_id, region, _, iot_endpoint, webhook_url, iam) =
        resolve_channel_context(profile_name, channel_id_input).await?;

    let mut matching = Vec::new();
    if let Ok(users) = list_all_managed_iot_users(&iam).await {
        for u in users {
            let created_hint = Some(
                u.create_date()
                    .to_string()
                    .chars()
                    .take(16)
                    .collect::<String>()
                    .replace('T', " "),
            );
            if let Some(info) = inspect_candidate_iot_user(
                &iam,
                &channel_id,
                &region,
                &iot_endpoint,
                &webhook_url,
                u.user_name(),
                created_hint,
            )
            .await?
            {
                matching.push(info);
            }
        }
    } else {
        for candidate in candidate_user_names_for_channel(&channel_id) {
            if let Some(info) = inspect_candidate_iot_user(
                &iam,
                &channel_id,
                &region,
                &iot_endpoint,
                &webhook_url,
                &candidate,
                None,
            )
            .await?
            {
                matching.push(info);
            }
        }
    }

    matching.sort_by(|a, b| a.user_name.cmp(&b.user_name));
    Ok(matching)
}

pub async fn create_iot_device_key(
    profile_name: &str,
    channel_id_input: &str,
    custom_user_name: &str,
) -> Result<CreatedIotDeviceKeyDto, String> {
    let (channel_id, region, account_id, iot_endpoint, webhook_url, iam) =
        resolve_channel_context(profile_name, channel_id_input).await?;

    if webhook_url.is_empty() {
        return Err(format!(
            "Webhook channel \"{}\" does not exist yet in {}.",
            channel_id, region
        ));
    }

    let existing = list_iot_device_keys(profile_name, &channel_id).await?;
    let existing_names: HashSet<String> = existing
        .iter()
        .map(|u| u.user_name.to_ascii_lowercase())
        .collect();

    let chosen_name = if !custom_user_name.trim().is_empty() {
        let validated = validate_iam_username(custom_user_name)?;
        if existing_names.contains(&validated.to_ascii_lowercase()) {
            return Err(format!(
                "IAM user \"{}\" already exists for channel \"{}\".",
                validated, channel_id
            ));
        }
        validated
    } else {
        let mut picked = None;
        for candidate in candidate_user_names_for_channel(&channel_id) {
            if !existing_names.contains(&candidate.to_ascii_lowercase()) {
                picked = Some(candidate);
                break;
            }
        }
        match picked {
            Some(name) => name,
            None => {
                let ts = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs()
                    % 10_000;
                format!("{}-{}", sanitize_user_prefix(&channel_id), ts)
            }
        }
    };

    let tag_managed = IamTag::builder()
        .key("ManagedBy")
        .value("awsmanager")
        .build()
        .map_err(|e| e.to_string())?;
    let tag_purpose = IamTag::builder()
        .key("Purpose")
        .value("pos420-webhooks")
        .build()
        .map_err(|e| e.to_string())?;
    let tag_channel = IamTag::builder()
        .key("IotChannel")
        .value(&channel_id)
        .build()
        .map_err(|e| e.to_string())?;
    let tag_region = IamTag::builder()
        .key("IotRegion")
        .value(&region)
        .build()
        .map_err(|e| e.to_string())?;

    iam.create_user()
        .user_name(&chosen_name)
        .path(IOT_WEBHOOK_USER_PATH)
        .tags(tag_managed)
        .tags(tag_purpose)
        .tags(tag_channel)
        .tags(tag_region)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    iam.put_user_policy()
        .user_name(&chosen_name)
        .policy_name(IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME)
        .policy_document(build_subscribe_user_policy(&region, &account_id, &channel_id))
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    let key_resp = iam
        .create_access_key()
        .user_name(&chosen_name)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let access_key = key_resp
        .access_key()
        .ok_or_else(|| "AWS IAM did not return access key credentials.".to_string())?;

    Ok(CreatedIotDeviceKeyDto {
        channel_id: channel_id.clone(),
        user_name: chosen_name,
        region,
        webhook_url,
        iot_endpoint,
        iot_topic: build_topic(&channel_id),
        client_prefix: build_client_prefix(&channel_id),
        access_key_id: access_key.access_key_id().to_string(),
        secret_access_key: access_key.secret_access_key().to_string(),
    })
}

pub async fn recreate_iot_device_key(
    profile_name: &str,
    channel_id_input: &str,
    user_name_input: &str,
) -> Result<CreatedIotDeviceKeyDto, String> {
    let (channel_id, region, account_id, iot_endpoint, webhook_url, iam) =
        resolve_channel_context(profile_name, channel_id_input).await?;
    let user_name = validate_iam_username(user_name_input)?;

    iam.put_user_policy()
        .user_name(&user_name)
        .policy_name(IOT_WEBHOOK_SUBSCRIBE_POLICY_NAME)
        .policy_document(build_subscribe_user_policy(&region, &account_id, &channel_id))
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;

    let existing_keys = iam
        .list_access_keys()
        .user_name(&user_name)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    for k in existing_keys.access_key_metadata() {
        if let Some(key_id) = k.access_key_id() {
            iam.delete_access_key()
                .user_name(&user_name)
                .access_key_id(key_id)
                .send()
                .await
                .map_err(|e| format_aws_err(&e))?;
        }
    }

    let key_resp = iam
        .create_access_key()
        .user_name(&user_name)
        .send()
        .await
        .map_err(|e| format_aws_err(&e))?;
    let access_key = key_resp
        .access_key()
        .ok_or_else(|| "AWS IAM did not return recreated access key credentials.".to_string())?;

    Ok(CreatedIotDeviceKeyDto {
        channel_id: channel_id.clone(),
        user_name,
        region,
        webhook_url,
        iot_endpoint,
        iot_topic: build_topic(&channel_id),
        client_prefix: build_client_prefix(&channel_id),
        access_key_id: access_key.access_key_id().to_string(),
        secret_access_key: access_key.secret_access_key().to_string(),
    })
}

pub async fn revoke_iot_device_key(profile_name: &str, user_name: &str) -> Result<(), String> {
    revoke_bucket_iam_user(profile_name, user_name).await
}

pub async fn send_test_iot_webhook(input: WebhookTestInput) -> Result<WebhookTestResultDto, String> {
    let target = input.webhook_url.trim().to_string();
    if !target.starts_with("https://") {
        return Err("Webhook URL must be a valid https:// URL.".to_string());
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();

    let resolved_tx_id = input
        .client_transaction_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| format!("test-tx-{}", now_ms));

    let merchant_code = input
        .merchant_code
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("TESTSHOP");

    let payload = json!({
        "id": format!("evt-{}", now_ms),
        "event_type": "solo.transaction.updated",
        "payload": {
            "client_transaction_id": resolved_tx_id,
            "merchant_code": merchant_code,
            "status": "successful"
        }
    });

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let started = Instant::now();
    let resp = client
        .post(&target)
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Webhook POST failed: {}", e))?;

    let latency_ms = started.elapsed().as_millis() as u64;
    let status_code = resp.status().as_u16();
    let ok = resp.status().is_success();
    let response_body = resp.text().await.unwrap_or_default();

    Ok(WebhookTestResultDto {
        ok,
        status_code,
        latency_ms,
        client_transaction_id: resolved_tx_id,
        response_body,
    })
}

pub async fn decommission_iot_security_warning(
    profile_name: &str,
    kind: &str,
    resource_id: &str,
) -> Result<String, String> {
    let (_, apigw, iot, _, _) = resolve_region_and_clients(profile_name).await?;
    let clean_id = resource_id.trim();
    if clean_id.is_empty() {
        return Err("Resource identifier is required.".to_string());
    }

    match kind {
        "unvalidated-legacy-api" => {
            apigw
                .delete_rest_api()
                .rest_api_id(clean_id)
                .send()
                .await
                .map_err(|e| format_aws_err(&e))?;
            Ok(format!(
                "Deleted legacy API Gateway REST API \"{}\".",
                clean_id
            ))
        }
        "wildcard-iot-policy" => {
            let targets_resp = iot
                .list_targets_for_policy()
                .policy_name(clean_id)
                .send()
                .await
                .map_err(|e| format_aws_err(&e))?;
            for target in targets_resp.targets() {
                iot.detach_policy()
                    .policy_name(clean_id)
                    .target(target)
                    .send()
                    .await
                    .map_err(|e| format_aws_err(&e))?;
            }
            let versions_resp = iot
                .list_policy_versions()
                .policy_name(clean_id)
                .send()
                .await
                .map_err(|e| format_aws_err(&e))?;
            for ver in versions_resp.policy_versions() {
                if !ver.is_default_version() {
                    if let Some(vid) = ver.version_id() {
                        iot.delete_policy_version()
                            .policy_name(clean_id)
                            .policy_version_id(vid)
                            .send()
                            .await
                            .map_err(|e| format_aws_err(&e))?;
                    }
                }
            }
            iot.delete_policy()
                .policy_name(clean_id)
                .send()
                .await
                .map_err(|e| format_aws_err(&e))?;
            Ok(format!(
                "Detached and deleted wildcard IoT Policy \"{}\".",
                clean_id
            ))
        }
        _ => Err(format!("Unsupported security warning kind \"{}\".", kind)),
    }
}
