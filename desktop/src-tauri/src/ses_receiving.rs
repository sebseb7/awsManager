use crate::aws_client::{build_sdk_config, format_aws_err};
use crate::s3::client_for_bucket;
use aws_sdk_iam::error::ProvideErrorMetadata as IamProvideErrorMetadata;
use aws_sdk_iam::types::Tag as IamTag;
use aws_sdk_iam::Client as IamClient;
use aws_sdk_lambda::error::ProvideErrorMetadata as LambdaProvideErrorMetadata;
use aws_sdk_lambda::primitives::Blob;
use aws_sdk_lambda::types::{Environment, FunctionCode, LastUpdateStatus, Runtime, State as LambdaState};
use aws_sdk_lambda::Client as LambdaClient;
use aws_sdk_s3::error::ProvideErrorMetadata as S3ProvideErrorMetadata;
use aws_sdk_ses::types::{InvocationType, LambdaAction, ReceiptAction, ReceiptRule, S3Action, TlsPolicy};
use aws_sdk_ses::Client as SesClient;
use aws_sdk_sts::Client as StsClient;
use aws_types::SdkConfig;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap};
use std::time::Duration;

pub const SES_FORWARDER_PREFIX: &str = "awsmanager-ses-fwd-";
pub const SES_FORWARDER_ROLE_PATH: &str = "/ses-forwarder-roles/";
pub const SES_FORWARDER_ROLE_PREFIX: &str = "awsmanager-ses-forwarder-";
pub const SES_FORWARDER_POLICY_NAME: &str = "SesForwarderExecutionPolicy";
pub const SES_FORWARDER_RUNTIME_STR: &str = "nodejs26.x";
pub const SES_FORWARDER_MIN_NODE_MAJOR: u32 = 26;
pub const SES_FORWARDER_HANDLER: &str = "index.handler";
pub const SES_FORWARDER_STATEMENT_ID: &str = "AllowSESInvoke";

pub fn is_forwarder_runtime_outdated(runtime: &str) -> bool {
    let trimmed = runtime.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    if let Some(rest) = trimmed.strip_prefix("nodejs") {
        if let Some(major_str) = rest.strip_suffix(".x") {
            if let Ok(major) = major_str.parse::<u32>() {
                return major < SES_FORWARDER_MIN_NODE_MAJOR;
            }
        }
    }
    trimmed != SES_FORWARDER_RUNTIME_STR
}

const SES_FORWARDER_LAMBDA_CODE: &str = r#"import { S3Client, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { SESClient, SendRawEmailCommand } from '@aws-sdk/client-ses';

const s3 = new S3Client({});
const ses = new SESClient({});

const STRIP_HEADERS = new Set([
  'return-path',
  'sender',
  'message-id',
  'dkim-signature',
  'domainkey-signature',
  'x-ses-dkim-signature',
]);

async function streamToBuffer(stream) {
  if (Buffer.isBuffer(stream)) return stream;
  if (typeof stream?.transformToByteArray === 'function') {
    return Buffer.from(await stream.transformToByteArray());
  }
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function splitEmail(rawBuf) {
  const crlfIdx = rawBuf.indexOf('\r\n\r\n');
  const lfIdx = rawBuf.indexOf('\n\n');
  if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx <= lfIdx)) {
    return {
      headerText: rawBuf.subarray(0, crlfIdx).toString('utf8'),
      bodyBuf: rawBuf.subarray(crlfIdx + 4),
      eol: '\r\n',
    };
  }
  if (lfIdx !== -1) {
    return {
      headerText: rawBuf.subarray(0, lfIdx).toString('utf8'),
      bodyBuf: rawBuf.subarray(lfIdx + 2),
      eol: '\n',
    };
  }
  return {
    headerText: rawBuf.toString('utf8'),
    bodyBuf: Buffer.alloc(0),
    eol: '\r\n',
  };
}

function parseHeaders(headerText) {
  const lines = headerText.split(/\r?\n/);
  const headers = [];
  for (const line of lines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && headers.length > 0) {
      headers[headers.length - 1].raw += '\r\n' + line;
      headers[headers.length - 1].value += ' ' + line.trim();
    } else {
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        const name = line.slice(0, colonIdx).trim();
        const value = line.slice(colonIdx + 1).trim();
        headers.push({ name, lower: name.toLowerCase(), value, raw: line });
      }
    }
  }
  return headers;
}

function formatFromHeader(originalFrom, forwardFrom) {
  const cleaned = (originalFrom || '')
    .replace(/[\r\n<>"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return `From: ${forwardFrom}`;
  const asciiSafe = cleaned.replace(/[^\x20-\x7E]/g, '').trim();
  if (!asciiSafe) return `From: ${forwardFrom}`;
  const truncated = asciiSafe.length > 100 ? asciiSafe.slice(0, 100).trim() : asciiSafe;
  return `From: "${truncated}" <${forwardFrom}>`;
}

async function fetchRawEmail(bucket, prefix, messageId) {
  const trimmedPrefix = (prefix || '').trim();
  const candidates = [];
  if (!trimmedPrefix) {
    candidates.push(messageId);
  } else {
    const withSlash = trimmedPrefix.endsWith('/')
      ? `${trimmedPrefix}${messageId}`
      : `${trimmedPrefix}/${messageId}`;
    candidates.push(withSlash);
    const direct = `${trimmedPrefix}${messageId}`;
    if (direct !== withSlash) candidates.push(direct);
  }

  let lastErr;
  for (const key of candidates) {
    try {
      const resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return { rawBuf: await streamToBuffer(resp.Body), key };
    } catch (err) {
      lastErr = err;
      if (err?.name !== 'NoSuchKey' && err?.$metadata?.httpStatusCode !== 404) {
        throw err;
      }
    }
  }
  throw lastErr || new Error(`Email object ${messageId} not found in s3://${bucket}`);
}

export const handler = async (event) => {
  const record = event?.Records?.[0]?.ses;
  if (!record?.mail?.messageId) {
    console.log('No SES record found in event, skipping.');
    return { status: 'skipped' };
  }

  const bucket = process.env.S3_BUCKET;
  const prefix = process.env.S3_PREFIX || '';
  const forwardFrom = (process.env.FORWARD_FROM || '').trim();
  const forwardTo = (process.env.FORWARD_TO || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const subjectPrefix = (process.env.FORWARD_SUBJECT_PREFIX || '').trim();
  const deleteAfterForward = process.env.DELETE_AFTER_FORWARD === 'true';

  if (!bucket || !forwardFrom || forwardTo.length === 0) {
    throw new Error('Missing S3_BUCKET, FORWARD_FROM, or FORWARD_TO configuration.');
  }

  const messageId = record.mail.messageId;
  const { rawBuf, key: s3Key } = await fetchRawEmail(bucket, prefix, messageId);
  const { headerText, bodyBuf, eol } = splitEmail(rawBuf);
  const headers = parseHeaders(headerText);

  if (headers.some((h) => h.lower === 'x-awsmanager-forwarded')) {
    console.log(`Message ${messageId} already forwarded, skipping to prevent loop.`);
    return { status: 'loop_prevented' };
  }

  const origFromHeader = headers.find((h) => h.lower === 'from');
  const origFrom = origFromHeader?.value || record.mail.source || '';
  const hasReplyTo = headers.some((h) => h.lower === 'reply-to');
  const hasSubject = headers.some((h) => h.lower === 'subject');

  const outHeaders = [];
  for (const h of headers) {
    if (STRIP_HEADERS.has(h.lower)) continue;
    if (h.lower === 'from') {
      outHeaders.push(formatFromHeader(origFrom, forwardFrom));
      continue;
    }
    if (h.lower === 'subject' && subjectPrefix) {
      const normalizedPrefix = subjectPrefix.endsWith(' ') ? subjectPrefix : `${subjectPrefix} `;
      if (!h.value.startsWith(subjectPrefix)) {
        outHeaders.push(`Subject: ${normalizedPrefix}${h.value}`);
        continue;
      }
    }
    outHeaders.push(h.raw);
  }

  if (!origFromHeader) {
    outHeaders.push(formatFromHeader(origFrom, forwardFrom));
  }
  if (!hasReplyTo && origFrom) {
    outHeaders.push(`Reply-To: ${origFrom.replace(/[\r\n]+/g, ' ').trim()}`);
  }
  if (!hasSubject && subjectPrefix) {
    outHeaders.push(`Subject: ${subjectPrefix}`);
  }

  const originalRecipients = (record.receipt?.recipients || record.mail.destination || [])
    .join(', ')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  if (originalRecipients) {
    outHeaders.push(`X-Original-To: ${originalRecipients}`);
  }
  outHeaders.push('X-AwsManager-Forwarded: 1');

  const headerBuf = Buffer.from(outHeaders.join('\r\n') + eol + eol, 'utf8');
  const rawMessage = Buffer.concat([headerBuf, bodyBuf]);

  await ses.send(
    new SendRawEmailCommand({
      Source: forwardFrom,
      Destinations: forwardTo,
      RawMessage: { Data: rawMessage },
    })
  );

  let deletedFromS3 = false;
  if (deleteAfterForward) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: s3Key }));
    deletedFromS3 = true;
  }

  console.log(
    `Forwarded message ${messageId} to ${forwardTo.join(', ')}${deletedFromS3 ? ` and deleted s3://${bucket}/${s3Key}` : ''}`
  );
  return { status: 'forwarded', messageId, destinations: forwardTo, deletedFromS3 };
};
"#;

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
pub struct SesForwardActionDto {
    pub function_name: String,
    pub function_arn: String,
    pub forward_to: Vec<String>,
    pub forward_from: String,
    pub subject_prefix: String,
    pub delete_after_forward: bool,
    pub runtime: String,
    pub runtime_outdated: bool,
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
    pub forward_action: Option<SesForwardActionDto>,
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
    pub forward_enabled: Option<bool>,
    pub forward_to: Option<Vec<String>>,
    pub forward_from: Option<String>,
    pub forward_subject_prefix: Option<String>,
    pub forward_delete_from_s3: Option<bool>,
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

pub fn validate_email_address(raw: &str, label: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{} is required.", label));
    }
    if trimmed.len() > 254 {
        return Err(format!("{} is too long.", label));
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || matches!(c, '<' | '>' | ',' | ';' | '"' | '\r' | '\n'))
    {
        return Err(format!(
            "{} \"{}\" must be a plain email address without spaces or angle brackets.",
            label, trimmed
        ));
    }
    let parts: Vec<&str> = trimmed.split('@').collect();
    if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() {
        return Err(format!("{} \"{}\" is not a valid email address.", label, trimmed));
    }
    let domain = parts[1];
    if !domain.contains('.') || domain.starts_with('.') || domain.ends_with('.') || domain.contains("..") {
        return Err(format!(
            "{} \"{}\" must have a valid domain name.",
            label, trimmed
        ));
    }
    Ok(trimmed.to_string())
}

pub fn clean_forward_recipients(raw_list: &[String]) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    for entry in raw_list {
        for part in entry.split(',') {
            let trimmed = part.trim();
            if trimmed.is_empty() {
                continue;
            }
            let valid = validate_email_address(trimmed, "Forward destination email")?;
            let key = valid.to_ascii_lowercase();
            if seen.insert(key) {
                out.push(valid);
            }
        }
    }
    Ok(out)
}

fn validate_subject_prefix(raw: Option<&str>) -> Result<String, String> {
    let trimmed = raw.unwrap_or("").trim();
    if trimmed.contains('\r') || trimmed.contains('\n') {
        return Err("Forward subject prefix cannot contain newlines.".to_string());
    }
    if trimmed.len() > 64 {
        return Err("Forward subject prefix must be 64 characters or fewer.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn build_forwarder_function_name(rule_set_name: &str, rule_name: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("{}:{}", rule_set_name.trim(), rule_name.trim()).as_bytes());
    let digest = hasher.finalize();
    let hash8 = format!(
        "{:02x}{:02x}{:02x}{:02x}",
        digest[0], digest[1], digest[2], digest[3]
    );

    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in rule_name.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let slug = slug.trim_matches('-');
    let max_slug_len = 64 - SES_FORWARDER_PREFIX.len() - 1 - hash8.len();
    let truncated = if slug.is_empty() {
        "rule"
    } else if slug.len() > max_slug_len {
        slug[..max_slug_len].trim_end_matches('-')
    } else {
        slug
    };
    let final_slug = if truncated.is_empty() { "rule" } else { truncated };
    format!("{}{}-{}", SES_FORWARDER_PREFIX, final_slug, hash8)
}

pub fn extract_managed_forwarder_name(function_arn: &str) -> Option<String> {
    let trimmed = function_arn.trim();
    if trimmed.is_empty() {
        return None;
    }
    let name = if let Some(pos) = trimmed.find(":function:") {
        let rest = &trimmed[pos + ":function:".len()..];
        rest.split(':').next().unwrap_or("")
    } else {
        trimmed
    };
    if name.starts_with(SES_FORWARDER_PREFIX) {
        Some(name.to_string())
    } else {
        None
    }
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

pub fn build_single_file_zip(filename: &str, content: &[u8]) -> Vec<u8> {
    let name_bytes = filename.as_bytes();
    let name_len = name_bytes.len() as u16;
    let content_len = content.len() as u32;
    let crc = crc32_ieee(content);
    let mod_time: u16 = 0;
    let mod_date: u16 = 0x5821; // 2024-01-01

    let mut out = Vec::with_capacity(30 + name_bytes.len() + content.len() + 46 + name_bytes.len() + 22);

    // Local file header
    out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
    out.extend_from_slice(&20u16.to_le_bytes()); // version needed
    out.extend_from_slice(&0u16.to_le_bytes()); // flags
    out.extend_from_slice(&0u16.to_le_bytes()); // compression method: STORE
    out.extend_from_slice(&mod_time.to_le_bytes());
    out.extend_from_slice(&mod_date.to_le_bytes());
    out.extend_from_slice(&crc.to_le_bytes());
    out.extend_from_slice(&content_len.to_le_bytes());
    out.extend_from_slice(&content_len.to_le_bytes());
    out.extend_from_slice(&name_len.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // extra len
    out.extend_from_slice(name_bytes);
    out.extend_from_slice(content);

    let cd_offset = out.len() as u32;

    // Central directory header
    out.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
    out.extend_from_slice(&((3u16 << 8) | 20u16).to_le_bytes()); // Unix + ZIP 2.0
    out.extend_from_slice(&20u16.to_le_bytes()); // version needed
    out.extend_from_slice(&0u16.to_le_bytes()); // flags
    out.extend_from_slice(&0u16.to_le_bytes()); // compression method: STORE
    out.extend_from_slice(&mod_time.to_le_bytes());
    out.extend_from_slice(&mod_date.to_le_bytes());
    out.extend_from_slice(&crc.to_le_bytes());
    out.extend_from_slice(&content_len.to_le_bytes());
    out.extend_from_slice(&content_len.to_le_bytes());
    out.extend_from_slice(&name_len.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // extra len
    out.extend_from_slice(&0u16.to_le_bytes()); // comment len
    out.extend_from_slice(&0u16.to_le_bytes()); // disk number start
    out.extend_from_slice(&0u16.to_le_bytes()); // internal file attrs
    out.extend_from_slice(&(0o100644u32 << 16).to_le_bytes()); // external file attrs (-rw-r--r--)
    out.extend_from_slice(&0u32.to_le_bytes()); // local header offset
    out.extend_from_slice(name_bytes);

    let cd_size = (out.len() as u32) - cd_offset;

    // End of central directory record
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // disk number
    out.extend_from_slice(&0u16.to_le_bytes()); // disk with cd
    out.extend_from_slice(&1u16.to_le_bytes()); // entries on disk
    out.extend_from_slice(&1u16.to_le_bytes()); // total entries
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // comment len

    out
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h1 = (bytes[i + 1] as char).to_digit(16);
            let h2 = (bytes[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a << 4) | b) as u8);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn forwarder_role_name(region: &str) -> String {
    let clean = region.trim().to_ascii_lowercase();
    format!("{}{}", SES_FORWARDER_ROLE_PREFIX, clean)
        .chars()
        .take(64)
        .collect()
}

fn build_forwarder_trust_policy() -> String {
    json!({
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": { "Service": "lambda.amazonaws.com" },
                "Action": "sts:AssumeRole"
            }
        ]
    })
    .to_string()
}

fn normalize_kms_policy_resource(kms_arn: &str) -> String {
    let trimmed = kms_arn.trim();
    if let Some(idx) = trimmed.find(":alias/") {
        format!("{}:key/*", &trimmed[..idx])
    } else {
        trimmed.to_string()
    }
}

pub fn merge_forwarder_role_policy(
    existing_policy_json: Option<&str>,
    region: &str,
    account_id: &str,
    bucket_name: &str,
    kms_key_arn: Option<&str>,
    allow_s3_delete: bool,
) -> String {
    let mut s3_resources: BTreeSet<String> = BTreeSet::new();
    let mut s3_delete_resources: BTreeSet<String> = BTreeSet::new();
    let mut kms_resources: BTreeSet<String> = BTreeSet::new();

    if let Some(raw) = existing_policy_json.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(parsed) = serde_json::from_str::<Value>(raw) {
            let statements: Vec<&Value> = match parsed.get("Statement") {
                Some(Value::Array(arr)) => arr.iter().collect(),
                Some(obj @ Value::Object(_)) => vec![obj],
                _ => vec![],
            };
            for stmt in statements {
                let sid = stmt.get("Sid").and_then(|v| v.as_str()).unwrap_or("");
                let collect_res = |target: &mut BTreeSet<String>| match stmt.get("Resource") {
                    Some(Value::String(s)) => {
                        if !s.trim().is_empty() {
                            target.insert(s.trim().to_string());
                        }
                    }
                    Some(Value::Array(arr)) => {
                        for item in arr {
                            if let Some(s) = item.as_str() {
                                if !s.trim().is_empty() {
                                    target.insert(s.trim().to_string());
                                }
                            }
                        }
                    }
                    _ => {}
                };
                if sid == "S3ReadInbound" {
                    collect_res(&mut s3_resources);
                } else if sid == "S3DeleteInbound" {
                    collect_res(&mut s3_delete_resources);
                } else if sid == "KmsDecryptInbound" {
                    collect_res(&mut kms_resources);
                }
            }
        }
    }

    let bucket_arn = format!("arn:aws:s3:::{}/*", bucket_name.trim());
    s3_resources.insert(bucket_arn.clone());
    if allow_s3_delete {
        s3_delete_resources.insert(bucket_arn);
    }
    if let Some(kms) = kms_key_arn.map(str::trim).filter(|s| !s.is_empty()) {
        kms_resources.insert(normalize_kms_policy_resource(kms));
    }

    let mut statements = vec![
        json!({
            "Sid": "S3ReadInbound",
            "Effect": "Allow",
            "Action": ["s3:GetObject"],
            "Resource": s3_resources.into_iter().collect::<Vec<_>>()
        }),
        json!({
            "Sid": "SesSendForwarded",
            "Effect": "Allow",
            "Action": ["ses:SendRawEmail"],
            "Resource": "*"
        }),
        json!({
            "Sid": "CloudWatchLogs",
            "Effect": "Allow",
            "Action": [
                "logs:CreateLogGroup",
                "logs:CreateLogStream",
                "logs:PutLogEvents"
            ],
            "Resource": [
                format!("arn:aws:logs:{}:{}:log-group:/aws/lambda/{}*", region, account_id, SES_FORWARDER_PREFIX),
                format!("arn:aws:logs:{}:{}:log-group:/aws/lambda/{}*:*", region, account_id, SES_FORWARDER_PREFIX)
            ]
        }),
    ];

    if !s3_delete_resources.is_empty() {
        statements.push(json!({
            "Sid": "S3DeleteInbound",
            "Effect": "Allow",
            "Action": ["s3:DeleteObject"],
            "Resource": s3_delete_resources.into_iter().collect::<Vec<_>>()
        }));
    }

    if !kms_resources.is_empty() {
        statements.push(json!({
            "Sid": "KmsDecryptInbound",
            "Effect": "Allow",
            "Action": ["kms:Decrypt"],
            "Resource": kms_resources.into_iter().collect::<Vec<_>>()
        }));
    }

    json!({
        "Version": "2012-10-17",
        "Statement": statements
    })
    .to_string()
}

async fn resolve_account_id(config: &SdkConfig) -> Option<String> {
    let sts = StsClient::new(config);
    sts.get_caller_identity()
        .send()
        .await
        .ok()
        .and_then(|resp| resp.account().map(|s| s.to_string()))
}

async fn ensure_ses_forwarder_role(
    profile: &str,
    region: &str,
    account_id: &str,
    bucket_name: &str,
    kms_key_arn: Option<&str>,
    allow_s3_delete: bool,
) -> Result<(String, bool), String> {
    let iam_cfg = build_sdk_config(profile, Some("us-east-1")).await?;
    let iam = IamClient::new(&iam_cfg);
    let role_name = forwarder_role_name(region);

    let (role_arn, freshly_created) = match iam.get_role().role_name(&role_name).send().await {
        Ok(resp) => {
            let arn = resp
                .role()
                .map(|r| r.arn().to_string())
                .ok_or_else(|| format!("IAM role \"{}\" returned no ARN.", role_name))?;
            (arn, false)
        }
        Err(err) => {
            // Note: When a path-scoped IAM role (/ses-forwarder-roles/) does not exist yet,
            // AWS IAM evaluates iam:GetRole against the root path arn:aws:iam::<acct>:role/<name>
            // and returns AccessDenied instead of NoSuchEntity. Fall through to CreateRole
            // (which specifies Path="/ses-forwarder-roles/") so path-scoped IAM policies work.
            let code = IamProvideErrorMetadata::code(&err);
            let msg_lower = format_aws_err(&err).to_ascii_lowercase();
            let may_need_create = matches!(
                code,
                Some("NoSuchEntity") | Some("AccessDenied") | Some("AccessDeniedException")
            ) || msg_lower.contains("cannot be found")
                || msg_lower.contains("not authorized");
            if !may_need_create {
                return Err(format!(
                    "Failed to inspect IAM role \"{}\": {}",
                    role_name,
                    format_aws_err(&err)
                ));
            }
            let created = iam
                .create_role()
                .path(SES_FORWARDER_ROLE_PATH)
                .role_name(&role_name)
                .assume_role_policy_document(build_forwarder_trust_policy())
                .description("Managed by awsmanager for Amazon SES S3 -> external email forwarding")
                .tags(
                    IamTag::builder()
                        .key("ManagedBy")
                        .value("awsmanager")
                        .build()
                        .map_err(|e| format!("Failed to build IAM tag: {}", e))?,
                )
                .send()
                .await
                .map_err(|e| {
                    format!(
                        "Failed to create IAM execution role \"{}\" under {}: {}",
                        role_name,
                        SES_FORWARDER_ROLE_PATH,
                        format_aws_err(&e)
                    )
                })?;
            let arn = created
                .role()
                .map(|r| r.arn().to_string())
                .ok_or_else(|| format!("Created IAM role \"{}\" returned no ARN.", role_name))?;
            (arn, true)
        }
    };

    let existing_policy = match iam
        .get_role_policy()
        .role_name(&role_name)
        .policy_name(SES_FORWARDER_POLICY_NAME)
        .send()
        .await
    {
        Ok(resp) => Some(percent_decode(resp.policy_document())),
        Err(_) => None,
    };

    let merged_policy = merge_forwarder_role_policy(
        existing_policy.as_deref(),
        region,
        account_id,
        bucket_name,
        kms_key_arn,
        allow_s3_delete,
    );

    iam.put_role_policy()
        .role_name(&role_name)
        .policy_name(SES_FORWARDER_POLICY_NAME)
        .policy_document(merged_policy)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to attach inline policy to IAM role \"{}\": {}",
                role_name,
                format_aws_err(&e)
            )
        })?;

    Ok((role_arn, freshly_created))
}

async fn wait_for_lambda_ready(
    lambda: &LambdaClient,
    function_name: &str,
) -> Result<(), String> {
    for _ in 0..30 {
        match lambda
            .get_function_configuration()
            .function_name(function_name)
            .send()
            .await
        {
            Ok(cfg) => {
                let state = cfg.state();
                let update_status = cfg.last_update_status();
                if state == Some(&LambdaState::Failed) {
                    let reason = cfg.state_reason().unwrap_or("unknown reason");
                    return Err(format!(
                        "Lambda forwarder \"{}\" entered Failed state: {}",
                        function_name, reason
                    ));
                }
                let is_active = state.is_none() || state == Some(&LambdaState::Active);
                let update_done = update_status != Some(&LastUpdateStatus::InProgress);
                if is_active && update_done {
                    return Ok(());
                }
            }
            Err(_) => {}
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    Err(format!(
        "Timed out waiting for Lambda forwarder \"{}\" to become Active.",
        function_name
    ))
}

#[allow(clippy::too_many_arguments)]
async fn ensure_ses_forwarder_lambda(
    profile: &str,
    config: &SdkConfig,
    region: &str,
    account_id: &str,
    rule_set_name: &str,
    rule_name: &str,
    bucket_name: &str,
    object_key_prefix: &str,
    kms_key_arn: Option<&str>,
    forward_from: &str,
    forward_to: &[String],
    subject_prefix: &str,
    delete_after_forward: bool,
) -> Result<(String, String), String> {
    let (role_arn, freshly_created_role) = ensure_ses_forwarder_role(
        profile,
        region,
        account_id,
        bucket_name,
        kms_key_arn,
        delete_after_forward,
    )
    .await?;

    let function_name = build_forwarder_function_name(rule_set_name, rule_name);
    let zip_bytes = build_single_file_zip("index.mjs", SES_FORWARDER_LAMBDA_CODE.as_bytes());
    let local_sha256 = base64::engine::general_purpose::STANDARD.encode(Sha256::digest(&zip_bytes));

    let mut env_vars = HashMap::new();
    env_vars.insert("S3_BUCKET".to_string(), bucket_name.trim().to_string());
    env_vars.insert("S3_PREFIX".to_string(), object_key_prefix.trim().to_string());
    env_vars.insert("FORWARD_FROM".to_string(), forward_from.trim().to_string());
    env_vars.insert("FORWARD_TO".to_string(), forward_to.join(","));
    env_vars.insert("FORWARD_SUBJECT_PREFIX".to_string(), subject_prefix.trim().to_string());
    env_vars.insert(
        "DELETE_AFTER_FORWARD".to_string(),
        if delete_after_forward { "true" } else { "false" }.to_string(),
    );
    env_vars.insert("MANAGED_BY".to_string(), "awsmanager".to_string());
    env_vars.insert("RULE_SET".to_string(), rule_set_name.trim().to_string());
    env_vars.insert("RULE_NAME".to_string(), rule_name.trim().to_string());

    let env = Environment::builder().set_variables(Some(env_vars)).build();
    let lambda = LambdaClient::new(config);

    let existing_cfg = match lambda
        .get_function_configuration()
        .function_name(&function_name)
        .send()
        .await
    {
        Ok(cfg) => Some(cfg),
        Err(err) => {
            let is_not_found = LambdaProvideErrorMetadata::code(&err) == Some("ResourceNotFoundException")
                || format_aws_err(&err).to_ascii_lowercase().contains("not found");
            if is_not_found {
                None
            } else {
                return Err(format!(
                    "Failed to inspect Lambda forwarder \"{}\": {}",
                    function_name,
                    format_aws_err(&err)
                ));
            }
        }
    };

    let function_arn = if let Some(cfg) = existing_cfg {
        let needs_code_update = cfg.code_sha256().unwrap_or("") != local_sha256;
        if needs_code_update {
            wait_for_lambda_ready(&lambda, &function_name).await?;
            lambda
                .update_function_code()
                .function_name(&function_name)
                .zip_file(Blob::new(zip_bytes.clone()))
                .send()
                .await
                .map_err(|e| {
                    format!(
                        "Failed to update Lambda forwarder code \"{}\": {}",
                        function_name,
                        format_aws_err(&e)
                    )
                })?;
            wait_for_lambda_ready(&lambda, &function_name).await?;
        }

        wait_for_lambda_ready(&lambda, &function_name).await?;
        let updated = lambda
            .update_function_configuration()
            .function_name(&function_name)
            .role(&role_arn)
            .handler(SES_FORWARDER_HANDLER)
            .runtime(Runtime::Nodejs26x)
            .timeout(30)
            .memory_size(256)
            .environment(env)
            .send()
            .await
            .map_err(|e| {
                format!(
                    "Failed to update Lambda forwarder configuration \"{}\": {}",
                    function_name,
                    format_aws_err(&e)
                )
            })?;
        wait_for_lambda_ready(&lambda, &function_name).await?;

        updated
            .function_arn()
            .map(|s| s.to_string())
            .or_else(|| cfg.function_arn().map(|s| s.to_string()))
            .ok_or_else(|| format!("Lambda forwarder \"{}\" returned no ARN.", function_name))?
    } else {
        if freshly_created_role {
            // Brief initial pause for IAM role propagation before first CreateFunction attempt
            tokio::time::sleep(Duration::from_secs(3)).await;
        }

        let mut last_err = String::new();
        let mut created_arn: Option<String> = None;
        for attempt in 0..6 {
            let code = FunctionCode::builder()
                .zip_file(Blob::new(zip_bytes.clone()))
                .build();
            match lambda
                .create_function()
                .function_name(&function_name)
                .runtime(Runtime::Nodejs26x)
                .role(&role_arn)
                .handler(SES_FORWARDER_HANDLER)
                .code(code)
                .description(format!(
                    "AWS Manager SES email forwarder for {}/{}",
                    rule_set_name, rule_name
                ))
                .timeout(30)
                .memory_size(256)
                .environment(env.clone())
                .tags("ManagedBy", "awsmanager")
                .send()
                .await
            {
                Ok(resp) => {
                    created_arn = resp.function_arn().map(|s| s.to_string());
                    break;
                }
                Err(err) => {
                    let msg = format_aws_err(&err);
                    let lower = msg.to_ascii_lowercase();
                    if attempt < 5
                        && (lower.contains("cannot be assumed")
                            || lower.contains("role defined for the function"))
                    {
                        last_err = msg;
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        continue;
                    }
                    return Err(format!(
                        "Failed to create Lambda forwarder \"{}\": {}",
                        function_name, msg
                    ));
                }
            }
        }
        let arn = created_arn.ok_or_else(|| {
            format!(
                "Failed to create Lambda forwarder \"{}\" after IAM role propagation retries: {}",
                function_name, last_err
            )
        })?;
        wait_for_lambda_ready(&lambda, &function_name).await?;
        arn
    };

    // Grant Amazon SES permission to invoke the Lambda forwarder (idempotent)
    if let Err(err) = lambda
        .add_permission()
        .function_name(&function_name)
        .statement_id(SES_FORWARDER_STATEMENT_ID)
        .action("lambda:InvokeFunction")
        .principal("ses.amazonaws.com")
        .source_account(account_id)
        .send()
        .await
    {
        let already_exists = LambdaProvideErrorMetadata::code(&err) == Some("ResourceConflictException")
            || format_aws_err(&err).to_ascii_lowercase().contains("already exists");
        if !already_exists {
            return Err(format!(
                "Failed to grant Amazon SES invoke permission on Lambda \"{}\": {}",
                function_name,
                format_aws_err(&err)
            ));
        }
    }

    Ok((function_name, function_arn))
}

async fn delete_managed_forwarder_lambda_best_effort(config: &SdkConfig, function_name: &str) {
    if !function_name.starts_with(SES_FORWARDER_PREFIX) {
        return;
    }
    let lambda = LambdaClient::new(config);
    let _ = lambda.delete_function().function_name(function_name).send().await;
}

async fn hydrate_forward_action(
    lambda: &LambdaClient,
    function_name: String,
    function_arn: String,
) -> SesForwardActionDto {
    match lambda
        .get_function_configuration()
        .function_name(&function_name)
        .send()
        .await
    {
        Ok(cfg) => {
            let vars = cfg.environment().and_then(|e| e.variables());
            let forward_to = vars
                .and_then(|m| m.get("FORWARD_TO"))
                .map(|s| {
                    s.split(',')
                        .map(str::trim)
                        .filter(|v| !v.is_empty())
                        .map(|v| v.to_string())
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let forward_from = vars
                .and_then(|m| m.get("FORWARD_FROM"))
                .cloned()
                .unwrap_or_default();
            let subject_prefix = vars
                .and_then(|m| m.get("FORWARD_SUBJECT_PREFIX"))
                .cloned()
                .unwrap_or_default();
            let delete_after_forward = vars
                .and_then(|m| m.get("DELETE_AFTER_FORWARD"))
                .map(|s| s.eq_ignore_ascii_case("true"))
                .unwrap_or(false);
            let runtime = cfg
                .runtime()
                .map(|r| r.as_str().to_string())
                .unwrap_or_default();
            let runtime_outdated = is_forwarder_runtime_outdated(&runtime);
            SesForwardActionDto {
                function_name,
                function_arn,
                forward_to,
                forward_from,
                subject_prefix,
                delete_after_forward,
                runtime,
                runtime_outdated,
            }
        }
        Err(_) => SesForwardActionDto {
            function_name,
            function_arn,
            forward_to: Vec::new(),
            forward_from: String::new(),
            subject_prefix: String::new(),
            delete_after_forward: false,
            runtime: String::new(),
            runtime_outdated: false,
        },
    }
}

pub async fn upgrade_ses_forwarder_runtime(
    profile: &str,
    function_name: &str,
) -> Result<String, String> {
    let trimmed = function_name.trim();
    if !trimmed.starts_with(SES_FORWARDER_PREFIX) {
        return Err(format!(
            "Refusing to modify unmanaged Lambda function \"{}\". Only AWS Manager forwarders ({}*) are supported.",
            trimmed, SES_FORWARDER_PREFIX
        ));
    }

    let config = build_sdk_config(profile, None).await?;
    let lambda = LambdaClient::new(&config);

    wait_for_lambda_ready(&lambda, trimmed).await?;
    lambda
        .update_function_configuration()
        .function_name(trimmed)
        .runtime(Runtime::Nodejs26x)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to upgrade Lambda forwarder \"{}\" runtime to {}: {}",
                trimmed,
                SES_FORWARDER_RUNTIME_STR,
                format_aws_err(&e)
            )
        })?;
    wait_for_lambda_ready(&lambda, trimmed).await?;

    Ok(format!(
        "Upgraded Lambda forwarder \"{}\" runtime to {}.",
        trimmed, SES_FORWARDER_RUNTIME_STR
    ))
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
    let ses_region = base_config
        .region()
        .map(|r| r.as_ref().to_string())
        .unwrap_or_else(|| "us-east-1".to_string());
    let account_id = resolve_account_id(&base_config).await;
    let mut s3_client = client_for_bucket(profile, trimmed_bucket).await?;
    let mut created_bucket = false;

    let existing_policy: Option<String> = match s3_client
        .get_bucket_policy()
        .bucket(trimmed_bucket)
        .send()
        .await
    {
        Ok(resp) => resp.policy().map(|s| s.to_string()),
        Err(err) => {
            let code = S3ProvideErrorMetadata::code(&err);
            let err_text = format_aws_err(&err);
            let lower = err_text.to_ascii_lowercase();
            if code == Some("NoSuchBucketPolicy") {
                None
            } else if code == Some("NoSuchBucket")
                || lower.contains("nosuchbucket")
                || lower.contains("bucket does not exist")
            {
                crate::s3::create_bucket(profile, trimmed_bucket, Some(&ses_region))
                    .await
                    .map_err(|create_err| {
                        let cl = create_err.to_ascii_lowercase();
                        if cl.contains("bucketalreadyexists")
                            || cl.contains("not available")
                            || cl.contains("already exists")
                        {
                            let suggestion = match account_id.as_deref() {
                                Some(acct) => format!("{}-{}", trimmed_bucket, acct),
                                None => format!("{}-{}", trimmed_bucket, ses_region),
                            };
                            format!(
                                "S3 bucket \"{}\" does not exist in your account and the name is already taken globally in AWS. Try a globally unique name like \"{}\".",
                                trimmed_bucket, suggestion
                            )
                        } else {
                            format!(
                                "S3 bucket \"{}\" did not exist and auto-creation in {} failed: {}",
                                trimmed_bucket, ses_region, create_err
                            )
                        }
                    })?;
                created_bucket = true;
                s3_client = aws_sdk_s3::Client::new(&base_config);
                None
            } else {
                return Err(format!(
                    "Failed to read S3 bucket policy for \"{}\": {}",
                    trimmed_bucket, err_text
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

    if created_bucket {
        Ok(format!(
            "Created S3 bucket \"{}\" in {} and applied AllowSESPuts bucket policy.",
            trimmed_bucket, ses_region
        ))
    } else {
        Ok(format!(
            "Applied AllowSESPuts bucket policy to S3 bucket \"{}\".",
            trimmed_bucket
        ))
    }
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

fn resolve_kms_key_arn(
    input: &SesReceiptRuleInput,
    region: &str,
    account_id: Option<&str>,
) -> Result<Option<String>, String> {
    let explicit_kms = input
        .kms_key_arn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    if input.encrypt_message.unwrap_or(false) || explicit_kms.is_some() {
        if let Some(arn) = explicit_kms {
            Ok(Some(arn))
        } else if let Some(acct) = account_id.map(str::trim).filter(|s| !s.is_empty()) {
            Ok(Some(format!("arn:aws:kms:{}:{}:alias/aws/ses", region, acct)))
        } else {
            Err(
                "Could not determine AWS account ID for default aws/ses KMS key ARN. Provide an explicit KMS Key ARN or disable message encryption."
                    .to_string(),
            )
        }
    } else {
        Ok(None)
    }
}

fn build_s3_action(
    input: &SesReceiptRuleInput,
    kms_key_arn: Option<String>,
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

fn build_lambda_action(function_arn: &str) -> Result<ReceiptAction, String> {
    let lambda_action = LambdaAction::builder()
        .function_arn(function_arn)
        .invocation_type(InvocationType::Event)
        .build()
        .map_err(|e| format!("Failed to build Lambda forwarding action: {}", e))?;
    Ok(ReceiptAction::builder().lambda_action(lambda_action).build())
}

async fn extract_rule_dto(rule: &ReceiptRule, lambda: &LambdaClient) -> SesReceiptRuleDto {
    let mut s3_action_dto: Option<SesS3ActionDto> = None;
    let mut managed_lambda: Option<(String, String)> = None;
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
        if let Some(lam) = action.lambda_action() {
            if managed_lambda.is_none() {
                if let Some(fn_name) = extract_managed_forwarder_name(lam.function_arn()) {
                    managed_lambda = Some((fn_name, lam.function_arn().to_string()));
                } else {
                    other_action_types.push("LambdaAction".to_string());
                }
            } else {
                other_action_types.push("LambdaAction".to_string());
            }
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

    let forward_action = match managed_lambda {
        Some((fn_name, fn_arn)) => Some(hydrate_forward_action(lambda, fn_name, fn_arn).await),
        None => None,
    };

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
        forward_action,
        other_action_types,
    }
}

fn find_managed_forwarder_in_rule(rule: &ReceiptRule) -> Option<String> {
    for action in rule.actions() {
        if let Some(lam) = action.lambda_action() {
            if let Some(name) = extract_managed_forwarder_name(lam.function_arn()) {
                return Some(name);
            }
        }
    }
    None
}

fn preserved_non_managed_actions(rule: &ReceiptRule) -> Vec<ReceiptAction> {
    let mut actions = Vec::new();
    for action in rule.actions() {
        if action.s3_action().is_some() {
            continue;
        }
        if let Some(lam) = action.lambda_action() {
            if extract_managed_forwarder_name(lam.function_arn()).is_some() {
                continue;
            }
        }
        actions.push(action.clone());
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
    let lambda = LambdaClient::new(&config);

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

    let mut rules = Vec::with_capacity(resp.rules().len());
    for rule in resp.rules() {
        rules.push(extract_rule_dto(rule, &lambda).await);
    }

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

    let managed_lambdas: Vec<String> = match client
        .describe_receipt_rule_set()
        .rule_set_name(&valid_name)
        .send()
        .await
    {
        Ok(desc) => desc
            .rules()
            .iter()
            .filter_map(find_managed_forwarder_in_rule)
            .collect(),
        Err(_) => Vec::new(),
    };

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

    for fn_name in managed_lambdas {
        delete_managed_forwarder_lambda_best_effort(&config, &fn_name).await;
    }

    Ok(format!("Deleted SES receipt rule set \"{}\".", valid_name))
}

struct ValidatedForwardInput {
    forward_from: String,
    forward_to: Vec<String>,
    subject_prefix: String,
    delete_after_forward: bool,
}

fn parse_forward_input(input: &SesReceiptRuleInput) -> Result<Option<ValidatedForwardInput>, String> {
    if !input.forward_enabled.unwrap_or(false) {
        return Ok(None);
    }
    let forward_to = clean_forward_recipients(input.forward_to.as_deref().unwrap_or(&[]))?;
    if forward_to.is_empty() {
        return Err("At least one external forward destination email address is required.".to_string());
    }
    let forward_from = validate_email_address(
        input.forward_from.as_deref().unwrap_or(""),
        "Verified SES From address",
    )?;
    let subject_prefix = validate_subject_prefix(input.forward_subject_prefix.as_deref())?;
    Ok(Some(ValidatedForwardInput {
        forward_from,
        forward_to,
        subject_prefix,
        delete_after_forward: input.forward_delete_from_s3.unwrap_or(false),
    }))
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
    let forward_cfg = parse_forward_input(&input)?;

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
    let need_account_id = forward_cfg.is_some()
        || (input.encrypt_message.unwrap_or(false)
            && input
                .kms_key_arn
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .is_none());
    let account_id = if need_account_id {
        resolve_account_id(&config).await
    } else {
        None
    };

    let kms_key_arn = resolve_kms_key_arn(&input, &region, account_id.as_deref())?;
    let s3_action = build_s3_action(&input, kms_key_arn.clone())?;
    let mut actions = vec![s3_action];

    let mut forward_note = String::new();
    if let Some(ref fwd) = forward_cfg {
        let acct = account_id.as_deref().ok_or_else(|| {
            "Could not determine AWS account ID (sts:GetCallerIdentity) required to provision Lambda forwarder."
                .to_string()
        })?;
        let (_fn_name, fn_arn) = ensure_ses_forwarder_lambda(
            profile,
            &config,
            &region,
            acct,
            &valid_set,
            &valid_rule,
            bucket_name,
            input.object_key_prefix.as_deref().unwrap_or(""),
            kms_key_arn.as_deref(),
            &fwd.forward_from,
            &fwd.forward_to,
            &fwd.subject_prefix,
            fwd.delete_after_forward,
        )
        .await?;
        actions.push(build_lambda_action(&fn_arn)?);
        forward_note = format!(
            " and forwarding to {}{}",
            fwd.forward_to.join(", "),
            if fwd.delete_after_forward {
                " (auto-deleting from S3)"
            } else {
                ""
            }
        );
    }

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
        .set_actions(Some(actions))
        .build()
        .map_err(|e| format!("Failed to build SES receipt rule: {}", e))?;

    let after = input
        .after_rule_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let client = SesClient::new(&config);
    let max_attempts = if input.ensure_bucket_policy.unwrap_or(false) || forward_cfg.is_some() {
        6
    } else {
        1
    };
    let mut last_err = String::new();
    let mut created_ok = false;
    for attempt in 0..max_attempts {
        match client
            .create_receipt_rule()
            .rule_set_name(&valid_set)
            .set_after(after.clone())
            .rule(rule.clone())
            .send()
            .await
        {
            Ok(_) => {
                created_ok = true;
                break;
            }
            Err(e) => {
                let err_str = format_aws_err(&e);
                let lower = err_str.to_ascii_lowercase();
                if attempt + 1 < max_attempts
                    && (lower.contains("could not write to bucket")
                        || lower.contains("could not invoke")
                        || lower.contains("invalidlambdafunction")
                        || lower.contains("invalid lambda function state")
                        || lower.contains("function state"))
                {
                    last_err = err_str;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
                return Err(append_bucket_policy_hint(
                    format!("Failed to create receipt rule \"{}\": {}", valid_rule, err_str),
                    bucket_name,
                ));
            }
        }
    }
    if !created_ok {
        return Err(append_bucket_policy_hint(
            format!("Failed to create receipt rule \"{}\": {}", valid_rule, last_err),
            bucket_name,
        ));
    }

    Ok(format!(
        "Created SES receipt rule \"{}\" delivering to s3://{}{}{}.",
        valid_rule, bucket_name, forward_note, policy_note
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
    let forward_cfg = parse_forward_input(&input)?;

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
    let need_account_id = forward_cfg.is_some()
        || (input.encrypt_message.unwrap_or(false)
            && input
                .kms_key_arn
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .is_none());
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

    let previous_managed_fn = find_managed_forwarder_in_rule(existing_rule);
    let kms_key_arn = resolve_kms_key_arn(&input, &region, account_id.as_deref())?;
    let mut actions = vec![build_s3_action(&input, kms_key_arn.clone())?];

    let mut forward_note = String::new();
    if let Some(ref fwd) = forward_cfg {
        let acct = account_id.as_deref().ok_or_else(|| {
            "Could not determine AWS account ID (sts:GetCallerIdentity) required to provision Lambda forwarder."
                .to_string()
        })?;
        let (_fn_name, fn_arn) = ensure_ses_forwarder_lambda(
            profile,
            &config,
            &region,
            acct,
            &valid_set,
            &valid_rule,
            bucket_name,
            input.object_key_prefix.as_deref().unwrap_or(""),
            kms_key_arn.as_deref(),
            &fwd.forward_from,
            &fwd.forward_to,
            &fwd.subject_prefix,
            fwd.delete_after_forward,
        )
        .await?;
        actions.push(build_lambda_action(&fn_arn)?);
        forward_note = format!(
            " + forward -> {}{}",
            fwd.forward_to.join(", "),
            if fwd.delete_after_forward {
                " [auto-delete S3]"
            } else {
                ""
            }
        );
    }

    actions.extend(preserved_non_managed_actions(existing_rule));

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

    let max_attempts = if input.ensure_bucket_policy.unwrap_or(false) || forward_cfg.is_some() {
        6
    } else {
        1
    };
    let mut last_err = String::new();
    let mut updated_ok = false;
    for attempt in 0..max_attempts {
        match client
            .update_receipt_rule()
            .rule_set_name(&valid_set)
            .rule(updated_rule.clone())
            .send()
            .await
        {
            Ok(_) => {
                updated_ok = true;
                break;
            }
            Err(e) => {
                let err_str = format_aws_err(&e);
                let lower = err_str.to_ascii_lowercase();
                if attempt + 1 < max_attempts
                    && (lower.contains("could not write to bucket")
                        || lower.contains("could not invoke")
                        || lower.contains("invalidlambdafunction")
                        || lower.contains("invalid lambda function state")
                        || lower.contains("function state"))
                {
                    last_err = err_str;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
                return Err(append_bucket_policy_hint(
                    format!("Failed to update receipt rule \"{}\": {}", valid_rule, err_str),
                    bucket_name,
                ));
            }
        }
    }
    if !updated_ok {
        return Err(append_bucket_policy_hint(
            format!("Failed to update receipt rule \"{}\": {}", valid_rule, last_err),
            bucket_name,
        ));
    }

    if forward_cfg.is_none() {
        if let Some(old_fn) = previous_managed_fn {
            delete_managed_forwarder_lambda_best_effort(&config, &old_fn).await;
        }
    }

    Ok(format!(
        "Updated SES receipt rule \"{}\" (s3://{}{}){}.",
        valid_rule, bucket_name, forward_note, policy_note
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

    let managed_fn: Option<String> = match client
        .describe_receipt_rule_set()
        .rule_set_name(&valid_set)
        .send()
        .await
    {
        Ok(desc) => desc
            .rules()
            .iter()
            .find(|r| r.name() == valid_rule)
            .and_then(find_managed_forwarder_in_rule),
        Err(_) => None,
    };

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

    if let Some(fn_name) = managed_fn {
        delete_managed_forwarder_lambda_best_effort(&config, &fn_name).await;
    }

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

    #[test]
    fn test_forwarder_naming_and_validation() {
        let name = build_forwarder_function_name("stdweed2b", "amygdalaai.com");
        assert!(name.starts_with(SES_FORWARDER_PREFIX));
        assert!(name.len() <= 64);
        assert!(name.contains("amygdalaai-com"));
        // Deterministic
        assert_eq!(name, build_forwarder_function_name("stdweed2b", "amygdalaai.com"));
        // Different rule set produces different hash
        assert_ne!(name, build_forwarder_function_name("other-set", "amygdalaai.com"));

        // Very long rule name stays <= 64 chars
        let long_rule = "a".repeat(64);
        let long_fn = build_forwarder_function_name("stdweed2b", &long_rule);
        assert!(long_fn.len() <= 64);

        let arn = format!("arn:aws:lambda:eu-central-1:123456789012:function:{}", name);
        assert_eq!(extract_managed_forwarder_name(&arn), Some(name.clone()));
        assert_eq!(
            extract_managed_forwarder_name("arn:aws:lambda:eu-central-1:123456789012:function:custom-user-fn"),
            None
        );

        assert_eq!(
            validate_email_address("  alice@gmail.com ", "Forward").unwrap(),
            "alice@gmail.com"
        );
        assert!(validate_email_address("not-an-email", "Forward").is_err());
        assert!(validate_email_address("bad <a@b.com>", "Forward").is_err());
        assert!(validate_email_address("a@localhost", "Forward").is_err());

        let cleaned = clean_forward_recipients(&[
            "alice@gmail.com, BOB@outlook.com".to_string(),
            "bob@outlook.com".to_string(),
        ])
        .unwrap();
        assert_eq!(cleaned, vec!["alice@gmail.com", "BOB@outlook.com"]);
    }

    #[test]
    fn test_build_single_file_zip() {
        let payload = b"export const handler = async () => ({ ok: true });";
        let zip = build_single_file_zip("index.mjs", payload);
        // Local file header magic PK\x03\x04
        assert_eq!(&zip[0..4], &[0x50, 0x4b, 0x03, 0x04]);
        // Filename sits at offset 30
        assert_eq!(&zip[30..39], b"index.mjs");
        // Payload sits immediately after filename
        assert_eq!(&zip[39..39 + payload.len()], payload);
        // End of central directory magic PK\x05\x06 near end
        let eocd_pos = zip.len() - 22;
        assert_eq!(&zip[eocd_pos..eocd_pos + 4], &[0x50, 0x4b, 0x05, 0x06]);
    }

    #[test]
    fn test_merge_forwarder_role_policy() {
        let p1 = merge_forwarder_role_policy(
            None,
            "eu-central-1",
            "123456789012",
            "acme-inbound-mail",
            Some("arn:aws:kms:eu-central-1:123456789012:alias/aws/ses"),
            false,
        );
        let parsed1: Value = serde_json::from_str(&p1).unwrap();
        let stmts1 = parsed1["Statement"].as_array().unwrap();
        assert_eq!(stmts1.len(), 4);
        assert_eq!(stmts1[0]["Resource"], json!(["arn:aws:s3:::acme-inbound-mail/*"]));
        assert_eq!(
            stmts1[3]["Resource"],
            json!(["arn:aws:kms:eu-central-1:123456789012:key/*"])
        );

        let p2 = merge_forwarder_role_policy(
            Some(&p1),
            "eu-central-1",
            "123456789012",
            "acme-backups-prod",
            None,
            true,
        );
        let parsed2: Value = serde_json::from_str(&p2).unwrap();
        let stmts2 = parsed2["Statement"].as_array().unwrap();
        assert_eq!(
            stmts2[0]["Resource"],
            json!(["arn:aws:s3:::acme-backups-prod/*", "arn:aws:s3:::acme-inbound-mail/*"])
        );
        // S3DeleteInbound added only for bucket with allow_s3_delete=true, KMS preserved
        assert_eq!(stmts2.len(), 5);
        assert_eq!(stmts2[3]["Sid"], "S3DeleteInbound");
        assert_eq!(stmts2[3]["Action"], json!(["s3:DeleteObject"]));
        assert_eq!(stmts2[3]["Resource"], json!(["arn:aws:s3:::acme-backups-prod/*"]));
    }

    #[test]
    fn test_is_forwarder_runtime_outdated() {
        assert!(is_forwarder_runtime_outdated("nodejs20.x"));
        assert!(is_forwarder_runtime_outdated("nodejs22.x"));
        assert!(is_forwarder_runtime_outdated("nodejs24.x"));
        assert!(!is_forwarder_runtime_outdated("nodejs26.x"));
        assert!(!is_forwarder_runtime_outdated("nodejs28.x"));
        assert!(!is_forwarder_runtime_outdated(""));
    }
}
