use crate::aws_client::{build_sdk_config, format_aws_err};
use aws_sdk_costexplorer::types::{
    DateInterval as CeDateInterval, Dimension, DimensionValues, Expression, Granularity,
    GroupDefinition, GroupDefinitionType, Metric,
};
use aws_sdk_costexplorer::Client as CostExplorerClient;
use aws_sdk_invoicing::types::{
    BillingPeriod, InvoiceCurrencyAmount, InvoiceSummariesFilter, InvoiceSummariesSelector,
    ListInvoiceSummariesResourceType,
};
use aws_sdk_invoicing::Client as InvoicingClient;
use aws_sdk_sts::Client as StsClient;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::task::JoinSet;

const MONTH_ABBR: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostGroupItemDto {
    pub name: String,
    pub amount: f64,
    pub currency: String,
    pub share_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostTimePointDto {
    pub start: String,
    pub end: String,
    pub label: String,
    pub amount: f64,
    pub currency: String,
    pub estimated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostOverviewDto {
    pub account_id: String,
    pub period: String,
    pub period_label: String,
    pub start_date: String,
    pub end_date: String,
    pub granularity: String,
    pub group_by: String,
    pub currency: String,
    pub total_cost: f64,
    pub mtd_cost: Option<f64>,
    pub previous_month_cost: Option<f64>,
    pub mom_change_percent: Option<f64>,
    pub forecasted_month_end: Option<f64>,
    pub forecast_lower_bound: Option<f64>,
    pub forecast_upper_bound: Option<f64>,
    pub forecast_note: Option<String>,
    pub groups: Vec<CostGroupItemDto>,
    pub time_series: Vec<CostTimePointDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceUsageItemDto {
    pub usage_type: String,
    pub amount: f64,
    pub currency: String,
    pub usage_quantity: f64,
    pub usage_unit: String,
    pub share_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceCostDetailDto {
    pub service_name: String,
    pub start_date: String,
    pub end_date: String,
    pub total_cost: f64,
    pub currency: String,
    pub items: Vec<ServiceUsageItemDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceAmountDetailDto {
    pub currency_code: String,
    pub total_amount: String,
    pub total_amount_before_tax: String,
    pub sub_total_amount: String,
    pub tax_amount: String,
    pub discount_amount: String,
    pub fee_amount: String,
    pub exchange_rate: Option<String>,
    pub exchange_source_currency: Option<String>,
    pub exchange_target_currency: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceSummaryItemDto {
    pub invoice_id: String,
    pub account_id: String,
    pub billing_period: String,
    pub billing_year: i32,
    pub billing_month: i32,
    pub issued_date: String,
    pub due_date: String,
    pub invoice_type: String,
    pub bill_type: String,
    pub invoicing_entity: String,
    pub billing_entity: String,
    pub purchase_order_number: String,
    pub base_currency_amount: Option<InvoiceAmountDetailDto>,
    pub payment_currency_amount: Option<InvoiceAmountDetailDto>,
    pub tax_currency_amount: Option<InvoiceAmountDetailDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoicesOverviewDto {
    pub account_id: String,
    pub invoices: Vec<InvoiceSummaryItemDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedInvoicePdfDto {
    pub invoice_id: String,
    pub saved_path: String,
    pub bytes_written: usize,
    pub supplemental_count: usize,
}

/// Howard Hinnant's civil calendar algorithm: days since 1970-01-01 -> (year, month 1..=12, day 1..=31)
pub fn civil_from_days(days_since_epoch: i64) -> (i32, u32, u32) {
    let z = days_since_epoch + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year as i32, m as u32, d as u32)
}

/// Howard Hinnant's inverse civil calendar algorithm: (year, month, day) -> days since 1970-01-01
pub fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = (year as i64) - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = month as u64;
    let d = day as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + (doe as i64) - 719468
}

pub fn format_ymd(year: i32, month: u32, day: u32) -> String {
    format!("{:04}-{:02}-{:02}", year, month, day)
}

pub fn parse_ymd(s: &str) -> Result<(i32, u32, u32), String> {
    let trimmed = s.trim();
    let parts: Vec<&str> = trimmed.split('-').collect();
    if parts.len() != 3 {
        return Err(format!("Invalid date \"{}\". Expected YYYY-MM-DD.", trimmed));
    }
    let y: i32 = parts[0]
        .parse()
        .map_err(|_| format!("Invalid year in date \"{}\".", trimmed))?;
    let m: u32 = parts[1]
        .parse()
        .map_err(|_| format!("Invalid month in date \"{}\".", trimmed))?;
    let d: u32 = parts[2]
        .parse()
        .map_err(|_| format!("Invalid day in date \"{}\".", trimmed))?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return Err(format!("Out-of-range date \"{}\".", trimmed));
    }
    Ok((y, m, d))
}

pub fn add_months_first_day(year: i32, month: u32, delta_months: i32) -> (i32, u32, u32) {
    let total = (year * 12) + (month as i32 - 1) + delta_months;
    let next_year = total.div_euclid(12);
    let next_month = (total.rem_euclid(12) + 1) as u32;
    (next_year, next_month, 1)
}

pub fn add_days_ymd(year: i32, month: u32, day: u32, delta_days: i64) -> (i32, u32, u32) {
    let days = days_from_civil(year, month, day) + delta_days;
    civil_from_days(days)
}

pub fn format_epoch_secs_iso(secs: i64) -> String {
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    let ss = rem % 60;
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", y, m, d, hh, mm, ss)
}

fn today_utc_ymd() -> (i32, u32, u32) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    civil_from_days(secs.div_euclid(86400))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedPeriod {
    pub period: String,
    pub start_date: String,
    pub end_date: String,
    pub granularity: String,
    pub label: String,
}

pub fn resolve_period_range(
    period: &str,
    custom_start: Option<&str>,
    custom_end: Option<&str>,
    today: (i32, u32, u32),
) -> Result<ResolvedPeriod, String> {
    let (ty, tm, td) = today;
    let (tom_y, tom_m, tom_d) = add_days_ymd(ty, tm, td, 1);
    let tomorrow_str = format_ymd(tom_y, tom_m, tom_d);
    let cur_month_start = format_ymd(ty, tm, 1);

    let norm = period.trim().to_ascii_lowercase();
    match norm.as_str() {
        "" | "mtd" => {
            let mon = MONTH_ABBR[(tm as usize).saturating_sub(1).min(11)];
            Ok(ResolvedPeriod {
                period: "mtd".to_string(),
                start_date: cur_month_start,
                end_date: tomorrow_str,
                granularity: "DAILY".to_string(),
                label: format!("{} 1 – {} {}, {} (MTD)", mon, mon, td, ty),
            })
        }
        "last-month" => {
            let (py, pm, _) = add_months_first_day(ty, tm, -1);
            let mon = MONTH_ABBR[(pm as usize).saturating_sub(1).min(11)];
            Ok(ResolvedPeriod {
                period: "last-month".to_string(),
                start_date: format_ymd(py, pm, 1),
                end_date: cur_month_start,
                granularity: "DAILY".to_string(),
                label: format!("{} {} (Full Month)", mon, py),
            })
        }
        "3m" => {
            let (sy, sm, _) = add_months_first_day(ty, tm, -2);
            Ok(ResolvedPeriod {
                period: "3m".to_string(),
                start_date: format_ymd(sy, sm, 1),
                end_date: tomorrow_str,
                granularity: "MONTHLY".to_string(),
                label: "Last 3 Months".to_string(),
            })
        }
        "6m" => {
            let (sy, sm, _) = add_months_first_day(ty, tm, -5);
            Ok(ResolvedPeriod {
                period: "6m".to_string(),
                start_date: format_ymd(sy, sm, 1),
                end_date: tomorrow_str,
                granularity: "MONTHLY".to_string(),
                label: "Last 6 Months".to_string(),
            })
        }
        "12m" => {
            let (sy, sm, _) = add_months_first_day(ty, tm, -11);
            Ok(ResolvedPeriod {
                period: "12m".to_string(),
                start_date: format_ymd(sy, sm, 1),
                end_date: tomorrow_str,
                granularity: "MONTHLY".to_string(),
                label: "Last 12 Months".to_string(),
            })
        }
        "custom" => {
            let s = custom_start
                .map(|v| v.trim())
                .filter(|v| !v.is_empty())
                .ok_or_else(|| "Custom period requires startDate (YYYY-MM-DD).".to_string())?;
            let e = custom_end
                .map(|v| v.trim())
                .filter(|v| !v.is_empty())
                .ok_or_else(|| "Custom period requires endDate (YYYY-MM-DD).".to_string())?;
            let (sy, sm, sd) = parse_ymd(s)?;
            let (ey, em, ed) = parse_ymd(e)?;
            let s_days = days_from_civil(sy, sm, sd);
            let e_days = days_from_civil(ey, em, ed);
            if s_days >= e_days {
                return Err("Start date must be earlier than end date.".to_string());
            }
            let granularity = if e_days - s_days <= 45 {
                "DAILY".to_string()
            } else {
                "MONTHLY".to_string()
            };
            let s_fmt = format_ymd(sy, sm, sd);
            let e_fmt = format_ymd(ey, em, ed);
            Ok(ResolvedPeriod {
                period: "custom".to_string(),
                start_date: s_fmt.clone(),
                end_date: e_fmt.clone(),
                granularity,
                label: format!("{} to {}", s_fmt, e_fmt),
            })
        }
        other => Err(format!(
            "Unsupported cost period \"{}\". Use mtd, last-month, 3m, 6m, 12m, or custom.",
            other
        )),
    }
}

pub fn normalize_group_by(raw: &str) -> Result<String, String> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "" | "SERVICE" => Ok("SERVICE".to_string()),
        "REGION" => Ok("REGION".to_string()),
        "USAGE_TYPE" => Ok("USAGE_TYPE".to_string()),
        other => Err(format!(
            "Unsupported groupBy dimension \"{}\". Use SERVICE, REGION, or USAGE_TYPE.",
            other
        )),
    }
}

fn format_time_point_label(start: &str, granularity: &str) -> String {
    if let Ok((y, m, d)) = parse_ymd(start) {
        let mon = MONTH_ABBR[(m as usize).saturating_sub(1).min(11)];
        if granularity == "MONTHLY" {
            return format!("{} {}", mon, y);
        }
        return format!("{} {:02}", mon, d);
    }
    start.to_string()
}

fn round2(val: f64) -> f64 {
    (val * 100.0).round() / 100.0
}

fn parse_amount(raw: Option<&str>) -> f64 {
    raw.and_then(|s| s.trim().parse::<f64>().ok()).unwrap_or(0.0)
}

async fn resolve_account_id(profile: &str) -> Result<String, String> {
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let sts = StsClient::new(&config);
    let resp = sts
        .get_caller_identity()
        .send()
        .await
        .map_err(|e| format!("Failed to resolve AWS Account ID via STS: {}", format_aws_err(&e)))?;
    resp.account()
        .map(|s| s.to_string())
        .ok_or_else(|| "STS GetCallerIdentity returned no Account ID.".to_string())
}

pub async fn get_cost_overview(
    profile: &str,
    period: &str,
    group_by: &str,
    custom_start: Option<&str>,
    custom_end: Option<&str>,
) -> Result<CostOverviewDto, String> {
    let today = today_utc_ymd();
    let resolved = resolve_period_range(period, custom_start, custom_end, today)?;
    let group_key = normalize_group_by(group_by)?;

    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let ce = CostExplorerClient::new(&config);

    let account_id = resolve_account_id(profile).await.unwrap_or_default();

    let ce_granularity = if resolved.granularity == "MONTHLY" {
        Granularity::Monthly
    } else {
        Granularity::Daily
    };

    let time_period = CeDateInterval::builder()
        .start(&resolved.start_date)
        .end(&resolved.end_date)
        .build()
        .map_err(|e| format!("Invalid cost time period: {}", e))?;

    let group_def = GroupDefinition::builder()
        .r#type(GroupDefinitionType::Dimension)
        .key(&group_key)
        .build();

    let mut group_totals: HashMap<String, f64> = HashMap::new();
    let mut time_series: Vec<CostTimePointDto> = Vec::new();
    let mut currency = "USD".to_string();
    let mut next_token: Option<String> = None;

    loop {
        let mut req = ce
            .get_cost_and_usage()
            .time_period(time_period.clone())
            .granularity(ce_granularity.clone())
            .metrics("UnblendedCost")
            .group_by(group_def.clone());
        if let Some(ref tok) = next_token {
            req = req.next_page_token(tok);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("Failed to load AWS Cost Explorer data: {}", format_aws_err(&e)))?;

        for rbt in resp.results_by_time() {
            let start = rbt
                .time_period()
                .map(|tp| tp.start().to_string())
                .unwrap_or_default();
            let end = rbt
                .time_period()
                .map(|tp| tp.end().to_string())
                .unwrap_or_default();
            let estimated = rbt.estimated();

            let mut bucket_total = 0.0f64;
            if !rbt.groups().is_empty() {
                for g in rbt.groups() {
                    let key_name = g
                        .keys()
                        .first()
                        .cloned()
                        .unwrap_or_else(|| "Other".to_string());
                    let metric_val = g.metrics().and_then(|m| m.get("UnblendedCost"));
                    let amt = parse_amount(metric_val.and_then(|mv| mv.amount()));
                    if let Some(u) = metric_val.and_then(|mv| mv.unit()) {
                        if !u.trim().is_empty() {
                            currency = u.to_string();
                        }
                    }
                    bucket_total += amt;
                    *group_totals.entry(key_name).or_insert(0.0) += amt;
                }
            } else if let Some(total_map) = rbt.total() {
                if let Some(mv) = total_map.get("UnblendedCost") {
                    bucket_total = parse_amount(mv.amount());
                    if let Some(u) = mv.unit() {
                        if !u.trim().is_empty() {
                            currency = u.to_string();
                        }
                    }
                }
            }

            if let Some(existing) = time_series.iter_mut().find(|pt| pt.start == start) {
                existing.amount = round2(existing.amount + bucket_total);
                existing.estimated = existing.estimated || estimated;
            } else {
                time_series.push(CostTimePointDto {
                    label: format_time_point_label(&start, &resolved.granularity),
                    start,
                    end,
                    amount: round2(bucket_total),
                    currency: currency.clone(),
                    estimated,
                });
            }
        }

        match resp.next_page_token() {
            Some(tok) if !tok.is_empty() => next_token = Some(tok.to_string()),
            _ => break,
        }
    }

    time_series.sort_by(|a, b| a.start.cmp(&b.start));

    let total_cost = round2(group_totals.values().copied().sum::<f64>());
    let denom = total_cost.abs().max(0.000001);

    let mut groups: Vec<CostGroupItemDto> = group_totals
        .into_iter()
        .filter(|(_, amt)| amt.abs() >= 0.0005)
        .map(|(name, amt)| {
            let rounded = round2(amt);
            let share = if total_cost > 0.0 {
                ((amt / denom) * 1000.0).round() / 10.0
            } else {
                0.0
            };
            CostGroupItemDto {
                name,
                amount: rounded,
                currency: currency.clone(),
                share_percent: share,
            }
        })
        .collect();
    groups.sort_by(|a, b| {
        b.amount
            .partial_cmp(&a.amount)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.name.cmp(&b.name))
    });

    // Compute MTD, previous month & forecast metrics
    let (ty, tm, td) = today;
    let cur_month_prefix = format!("{:04}-{:02}", ty, tm);
    let (py, pm, _) = add_months_first_day(ty, tm, -1);
    let prev_month_prefix = format!("{:04}-{:02}", py, pm);

    let mut mtd_cost: Option<f64> = None;
    let mut previous_month_cost: Option<f64> = None;

    if resolved.period == "mtd" {
        mtd_cost = Some(total_cost);
        // Fetch previous full month total in 1 lightweight ungrouped call
        let prev_interval = CeDateInterval::builder()
            .start(format_ymd(py, pm, 1))
            .end(format_ymd(ty, tm, 1))
            .build()
            .ok();
        if let Some(interval) = prev_interval {
            if let Ok(prev_resp) = ce
                .get_cost_and_usage()
                .time_period(interval)
                .granularity(Granularity::Monthly)
                .metrics("UnblendedCost")
                .send()
                .await
            {
                let prev_sum: f64 = prev_resp
                    .results_by_time()
                    .iter()
                    .filter_map(|r| r.total().and_then(|t| t.get("UnblendedCost")))
                    .map(|mv| parse_amount(mv.amount()))
                    .sum();
                previous_month_cost = Some(round2(prev_sum));
            }
        }
    } else if resolved.granularity == "MONTHLY" {
        if let Some(cur_pt) = time_series
            .iter()
            .find(|p| p.start.starts_with(&cur_month_prefix))
        {
            mtd_cost = Some(cur_pt.amount);
        }
        if let Some(prev_pt) = time_series
            .iter()
            .find(|p| p.start.starts_with(&prev_month_prefix))
        {
            previous_month_cost = Some(prev_pt.amount);
        }
    } else if resolved.period == "last-month" {
        previous_month_cost = Some(total_cost);
    }

    // Forecast remaining days in current billing month
    let mut forecasted_month_end: Option<f64> = None;
    let mut forecast_lower_bound: Option<f64> = None;
    let mut forecast_upper_bound: Option<f64> = None;
    let mut forecast_note: Option<String> = None;

    if let Some(mtd_val) = mtd_cost {
        let (tom_y, tom_m, tom_d) = add_days_ymd(ty, tm, td, 1);
        let (nm_y, nm_m, nm_d) = add_months_first_day(ty, tm, 1);
        let tom_days = days_from_civil(tom_y, tom_m, tom_d);
        let nm_days = days_from_civil(nm_y, nm_m, nm_d);

        if tom_days >= nm_days {
            forecasted_month_end = Some(mtd_val);
            forecast_note =
                Some("Final day of billing month — forecast matches current MTD spend.".to_string());
        } else if let Ok(fc_interval) = CeDateInterval::builder()
            .start(format_ymd(tom_y, tom_m, tom_d))
            .end(format_ymd(nm_y, nm_m, nm_d))
            .build()
        {
            match ce
                .get_cost_forecast()
                .time_period(fc_interval)
                .metric(Metric::UnblendedCost)
                .granularity(Granularity::Monthly)
                .prediction_interval_level(80)
                .send()
                .await
            {
                Ok(fc_resp) => {
                    let rem_mean = parse_amount(fc_resp.total().and_then(|t| t.amount()));
                    forecasted_month_end = Some(round2(mtd_val + rem_mean));
                    if let Some(first_fc) = fc_resp.forecast_results_by_time().first() {
                        if let Some(lb) = first_fc.prediction_interval_lower_bound() {
                            if let Ok(v) = lb.parse::<f64>() {
                                forecast_lower_bound = Some(round2(mtd_val + v.max(0.0)));
                            }
                        }
                        if let Some(ub) = first_fc.prediction_interval_upper_bound() {
                            if let Ok(v) = ub.parse::<f64>() {
                                forecast_upper_bound = Some(round2(mtd_val + v.max(0.0)));
                            }
                        }
                    }
                }
                Err(e) => {
                    forecast_note = Some(format!(
                        "Forecast unavailable: {}",
                        format_aws_err(&e)
                    ));
                }
            }
        }
    }

    let mom_change_percent = match (forecasted_month_end.or(mtd_cost), previous_month_cost) {
        (Some(cur), Some(prev)) if prev > 0.005 => {
            Some((((cur - prev) / prev) * 1000.0).round() / 10.0)
        }
        _ => None,
    };

    Ok(CostOverviewDto {
        account_id,
        period: resolved.period,
        period_label: resolved.label,
        start_date: resolved.start_date,
        end_date: resolved.end_date,
        granularity: resolved.granularity,
        group_by: group_key,
        currency,
        total_cost,
        mtd_cost,
        previous_month_cost,
        mom_change_percent,
        forecasted_month_end,
        forecast_lower_bound,
        forecast_upper_bound,
        forecast_note,
        groups,
        time_series,
    })
}

pub async fn get_service_cost_details(
    profile: &str,
    service_name: &str,
    start_date: &str,
    end_date: &str,
) -> Result<ServiceCostDetailDto, String> {
    let clean_service = service_name.trim();
    if clean_service.is_empty() {
        return Err("Service name is required.".to_string());
    }
    parse_ymd(start_date)?;
    parse_ymd(end_date)?;

    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let ce = CostExplorerClient::new(&config);

    let time_period = CeDateInterval::builder()
        .start(start_date.trim())
        .end(end_date.trim())
        .build()
        .map_err(|e| format!("Invalid date interval: {}", e))?;

    let filter = Expression::builder()
        .dimensions(
            DimensionValues::builder()
                .key(Dimension::Service)
                .values(clean_service)
                .build(),
        )
        .build();

    let group_def = GroupDefinition::builder()
        .r#type(GroupDefinitionType::Dimension)
        .key("USAGE_TYPE")
        .build();

    let mut usage_map: HashMap<String, (f64, f64, String)> = HashMap::new();
    let mut currency = "USD".to_string();
    let mut next_token: Option<String> = None;

    loop {
        let mut req = ce
            .get_cost_and_usage()
            .time_period(time_period.clone())
            .granularity(Granularity::Monthly)
            .filter(filter.clone())
            .metrics("UnblendedCost")
            .metrics("UsageQuantity")
            .group_by(group_def.clone());
        if let Some(ref tok) = next_token {
            req = req.next_page_token(tok);
        }

        let resp = req.send().await.map_err(|e| {
            format!(
                "Failed to load usage breakdown for \"{}\": {}",
                clean_service,
                format_aws_err(&e)
            )
        })?;

        for rbt in resp.results_by_time() {
            for g in rbt.groups() {
                let ut = g
                    .keys()
                    .first()
                    .cloned()
                    .unwrap_or_else(|| "Other".to_string());
                let cost_mv = g.metrics().and_then(|m| m.get("UnblendedCost"));
                let qty_mv = g.metrics().and_then(|m| m.get("UsageQuantity"));
                let amt = parse_amount(cost_mv.and_then(|mv| mv.amount()));
                let qty = parse_amount(qty_mv.and_then(|mv| mv.amount()));
                let unit = qty_mv
                    .and_then(|mv| mv.unit())
                    .unwrap_or("")
                    .to_string();
                if let Some(u) = cost_mv.and_then(|mv| mv.unit()) {
                    if !u.trim().is_empty() {
                        currency = u.to_string();
                    }
                }
                let entry = usage_map
                    .entry(ut)
                    .or_insert_with(|| (0.0, 0.0, unit.clone()));
                entry.0 += amt;
                entry.1 += qty;
                if entry.2.is_empty() && !unit.is_empty() {
                    entry.2 = unit;
                }
            }
        }

        match resp.next_page_token() {
            Some(tok) if !tok.is_empty() => next_token = Some(tok.to_string()),
            _ => break,
        }
    }

    let total_cost = round2(usage_map.values().map(|v| v.0).sum::<f64>());
    let denom = total_cost.abs().max(0.000001);

    let mut items: Vec<ServiceUsageItemDto> = usage_map
        .into_iter()
        .filter(|(_, (amt, qty, _))| amt.abs() >= 0.0005 || qty.abs() > 0.0)
        .map(|(usage_type, (amt, qty, usage_unit))| {
            let share = if total_cost > 0.0 {
                ((amt / denom) * 1000.0).round() / 10.0
            } else {
                0.0
            };
            ServiceUsageItemDto {
                usage_type,
                amount: round2(amt),
                currency: currency.clone(),
                usage_quantity: (qty * 1000.0).round() / 1000.0,
                usage_unit,
                share_percent: share,
            }
        })
        .collect();

    items.sort_by(|a, b| {
        b.amount
            .partial_cmp(&a.amount)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.usage_type.cmp(&b.usage_type))
    });

    Ok(ServiceCostDetailDto {
        service_name: clean_service.to_string(),
        start_date: start_date.trim().to_string(),
        end_date: end_date.trim().to_string(),
        total_cost,
        currency,
        items,
    })
}

fn map_invoice_currency_amount(src: &InvoiceCurrencyAmount) -> InvoiceAmountDetailDto {
    let breakdown = src.amount_breakdown();
    let sub_total = breakdown
        .and_then(|b| b.sub_total_amount())
        .or_else(|| src.total_amount_before_tax())
        .unwrap_or("0.00")
        .to_string();
    let tax = breakdown
        .and_then(|b| b.taxes())
        .and_then(|t| t.total_amount())
        .unwrap_or("0.00")
        .to_string();
    let discount = breakdown
        .and_then(|b| b.discounts())
        .and_then(|d| d.total_amount())
        .unwrap_or("0.00")
        .to_string();
    let fee = breakdown
        .and_then(|b| b.fees())
        .and_then(|f| f.total_amount())
        .unwrap_or("0.00")
        .to_string();
    let fx = src.currency_exchange_details();

    InvoiceAmountDetailDto {
        currency_code: src.currency_code().unwrap_or("USD").to_string(),
        total_amount: src.total_amount().unwrap_or("0.00").to_string(),
        total_amount_before_tax: src.total_amount_before_tax().unwrap_or("0.00").to_string(),
        sub_total_amount: sub_total,
        tax_amount: tax,
        discount_amount: discount,
        fee_amount: fee,
        exchange_rate: fx.and_then(|e| e.rate()).map(|s| s.to_string()),
        exchange_source_currency: fx
            .and_then(|e| e.source_currency_code())
            .map(|s| s.to_string()),
        exchange_target_currency: fx
            .and_then(|e| e.target_currency_code())
            .map(|s| s.to_string()),
    }
}

pub fn recent_billing_periods(today: (i32, u32, u32), months: usize) -> Vec<(i32, u32)> {
    let (ty, tm, _) = today;
    (0..months)
        .map(|i| {
            let (y, m, _) = add_months_first_day(ty, tm, -(i as i32));
            (y, m)
        })
        .collect()
}

async fn fetch_invoices_for_billing_period(
    client: &InvoicingClient,
    selector: &InvoiceSummariesSelector,
    account_id: &str,
    year: i32,
    month: u32,
) -> Result<Vec<InvoiceSummaryItemDto>, String> {
    let bp = BillingPeriod::builder()
        .year(year)
        .month(month as i32)
        .build()
        .map_err(|e| format!("Failed to build billing period {}-{:02}: {}", year, month, e))?;
    let filter = InvoiceSummariesFilter::builder().billing_period(bp).build();

    let mut out: Vec<InvoiceSummaryItemDto> = Vec::new();
    let mut next_token: Option<String> = None;

    for _ in 0..5 {
        let mut req = client
            .list_invoice_summaries()
            .selector(selector.clone())
            .filter(filter.clone())
            .max_results(100);
        if let Some(ref tok) = next_token {
            req = req.next_token(tok);
        }

        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                let msg = format_aws_err(&e);
                let lower = msg.to_ascii_lowercase();
                if lower.contains("resourcenotfound") || lower.contains("not found") {
                    return Ok(out);
                }
                return Err(format!("Failed to load AWS invoices: {}", msg));
            }
        };

        for inv in resp.invoice_summaries() {
            let (by, bm) = inv
                .billing_period()
                .map(|p| (p.year(), p.month()))
                .unwrap_or((year, month as i32));
            let billing_period = if by > 0 && bm > 0 {
                format!("{:04}-{:02}", by, bm)
            } else {
                "-".to_string()
            };

            let issued_date = inv
                .issued_date()
                .map(|d| format_epoch_secs_iso(d.secs()))
                .unwrap_or_else(|| "-".to_string());
            let due_date = inv
                .due_date()
                .map(|d| format_epoch_secs_iso(d.secs()))
                .unwrap_or_else(|| "-".to_string());

            let invoicing_entity = inv
                .entity()
                .and_then(|e| e.invoicing_entity())
                .unwrap_or("Amazon Web Services")
                .to_string();
            let billing_entity = inv
                .entity()
                .and_then(|e| e.billing_entity())
                .map(|be| be.as_str().to_string())
                .unwrap_or_else(|| "AWS".to_string());

            out.push(InvoiceSummaryItemDto {
                invoice_id: inv.invoice_id().unwrap_or("-").to_string(),
                account_id: inv.account_id().unwrap_or(account_id).to_string(),
                billing_period,
                billing_year: by,
                billing_month: bm,
                issued_date,
                due_date,
                invoice_type: inv
                    .invoice_type()
                    .map(|t| t.as_str().to_string())
                    .unwrap_or_else(|| "INVOICE".to_string()),
                bill_type: inv
                    .bill_type()
                    .map(|t| t.as_str().to_string())
                    .unwrap_or_else(|| "ANNIVERSARY".to_string()),
                invoicing_entity,
                billing_entity,
                purchase_order_number: inv.purchase_order_number().unwrap_or("").to_string(),
                base_currency_amount: inv
                    .base_currency_amount()
                    .map(map_invoice_currency_amount),
                payment_currency_amount: inv
                    .payment_currency_amount()
                    .map(map_invoice_currency_amount),
                tax_currency_amount: inv
                    .tax_currency_amount()
                    .map(map_invoice_currency_amount),
            });
        }

        match resp.next_token() {
            Some(tok) if !tok.is_empty() => next_token = Some(tok.to_string()),
            _ => break,
        }
    }

    Ok(out)
}

pub async fn list_invoices(profile: &str) -> Result<InvoicesOverviewDto, String> {
    let account_id = resolve_account_id(profile).await?;
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = InvoicingClient::new(&config);

    let selector = InvoiceSummariesSelector::builder()
        .resource_type(ListInvoiceSummariesResourceType::AccountId)
        .value(&account_id)
        .build()
        .map_err(|e| format!("Failed to build invoice selector: {}", e))?;

    // AWS Invoicing requires BillingPeriod or TimeInterval when querying by ACCOUNT_ID
    // (and limits TimeInterval without ReceiverRole to 1 month). Query the last 12
    // billing periods in batches of 4 to avoid throttling while supporting all history.
    let periods = recent_billing_periods(today_utc_ymd(), 12);
    let mut invoices: Vec<InvoiceSummaryItemDto> = Vec::new();
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut succeeded = 0usize;
    let mut first_error: Option<String> = None;

    for chunk in periods.chunks(4) {
        let mut set = JoinSet::new();
        for &(year, month) in chunk {
            let c = client.clone();
            let sel = selector.clone();
            let acct = account_id.clone();
            set.spawn(async move {
                fetch_invoices_for_billing_period(&c, &sel, &acct, year, month).await
            });
        }

        while let Some(joined) = set.join_next().await {
            match joined {
                Ok(Ok(batch)) => {
                    succeeded += 1;
                    for inv in batch {
                        let key = (inv.invoice_id.clone(), inv.billing_period.clone());
                        if seen.insert(key) {
                            invoices.push(inv);
                        }
                    }
                }
                Ok(Err(err)) => {
                    if first_error.is_none() {
                        first_error = Some(err);
                    }
                }
                Err(join_err) => {
                    if first_error.is_none() {
                        first_error = Some(format!("Invoice query task failed: {}", join_err));
                    }
                }
            }
        }
    }

    if succeeded == 0 {
        if let Some(err) = first_error {
            return Err(err);
        }
    }

    // Sort newest billing period / issued date first
    invoices.sort_by(|a, b| {
        b.billing_year
            .cmp(&a.billing_year)
            .then_with(|| b.billing_month.cmp(&a.billing_month))
            .then_with(|| b.issued_date.cmp(&a.issued_date))
            .then_with(|| a.invoice_id.cmp(&b.invoice_id))
    });

    Ok(InvoicesOverviewDto {
        account_id,
        invoices,
    })
}

pub async fn download_invoice_pdf(
    profile: &str,
    invoice_id: &str,
    destination_path: &str,
) -> Result<DownloadedInvoicePdfDto, String> {
    let clean_id = invoice_id.trim();
    if clean_id.is_empty() {
        return Err("Invoice ID is required.".to_string());
    }
    let clean_dest = destination_path.trim();
    if clean_dest.is_empty() {
        return Err("Destination file path is required.".to_string());
    }

    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = InvoicingClient::new(&config);

    let resp = client
        .get_invoice_pdf()
        .invoice_id(clean_id)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to fetch PDF download URL for invoice \"{}\": {}",
                clean_id,
                format_aws_err(&e)
            )
        })?;

    let pdf_meta = resp
        .invoice_pdf()
        .ok_or_else(|| format!("AWS returned no PDF document for invoice \"{}\".", clean_id))?;

    let url = pdf_meta
        .document_url()
        .filter(|u| !u.trim().is_empty())
        .ok_or_else(|| format!("Invoice \"{}\" has no downloadable PDF URL.", clean_id))?;

    let supplemental_count = pdf_meta.supplemental_documents().len();

    let http = reqwest::Client::new();
    let http_resp = http
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Failed downloading invoice PDF: {}", e))?;

    if !http_resp.status().is_success() {
        return Err(format!(
            "Failed downloading invoice PDF: HTTP {}",
            http_resp.status()
        ));
    }

    let bytes = http_resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading invoice PDF bytes: {}", e))?;

    let dest = Path::new(clean_dest);
    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create destination directory: {}", e))?;
        }
    }
    std::fs::write(dest, &bytes)
        .map_err(|e| format!("Failed writing invoice PDF to \"{}\": {}", clean_dest, e))?;

    Ok(DownloadedInvoicePdfDto {
        invoice_id: clean_id.to_string(),
        saved_path: clean_dest.to_string(),
        bytes_written: bytes.len(),
        supplemental_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_date_roundtrip_and_leap_years() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2024, 2, 29) + 1, days_from_civil(2024, 3, 1));
        assert_eq!(add_days_ymd(2026, 12, 31, 1), (2027, 1, 1));
        assert_eq!(add_months_first_day(2026, 1, -1), (2025, 12, 1));
        assert_eq!(add_months_first_day(2026, 12, 1), (2027, 1, 1));
        assert_eq!(add_months_first_day(2026, 3, -5), (2025, 10, 1));
    }

    #[test]
    fn resolve_period_ranges_correctly() {
        let today = (2026, 12, 30);

        let mtd = resolve_period_range("mtd", None, None, today).unwrap();
        assert_eq!(mtd.start_date, "2026-12-01");
        assert_eq!(mtd.end_date, "2026-12-31");
        assert_eq!(mtd.granularity, "DAILY");

        let last_m = resolve_period_range("last-month", None, None, today).unwrap();
        assert_eq!(last_m.start_date, "2026-11-01");
        assert_eq!(last_m.end_date, "2026-12-01");
        assert_eq!(last_m.granularity, "DAILY");

        let m3 = resolve_period_range("3m", None, None, today).unwrap();
        assert_eq!(m3.start_date, "2026-10-01");
        assert_eq!(m3.end_date, "2026-12-31");
        assert_eq!(m3.granularity, "MONTHLY");

        let m12 = resolve_period_range("12m", None, None, today).unwrap();
        assert_eq!(m12.start_date, "2026-01-01");
        assert_eq!(m12.end_date, "2026-12-31");

        let custom_short =
            resolve_period_range("custom", Some("2026-11-01"), Some("2026-12-01"), today).unwrap();
        assert_eq!(custom_short.granularity, "DAILY");

        let custom_long =
            resolve_period_range("custom", Some("2026-01-01"), Some("2026-06-01"), today).unwrap();
        assert_eq!(custom_long.granularity, "MONTHLY");

        assert!(resolve_period_range("custom", Some("2026-12-01"), Some("2026-11-01"), today).is_err());
        assert!(resolve_period_range("invalid", None, None, today).is_err());
    }

    #[test]
    fn normalize_group_by_validates_dimensions() {
        assert_eq!(normalize_group_by("service").unwrap(), "SERVICE");
        assert_eq!(normalize_group_by("REGION").unwrap(), "REGION");
        assert_eq!(normalize_group_by("usage_type").unwrap(), "USAGE_TYPE");
        assert!(normalize_group_by("TAG").is_err());
    }

    #[test]
    fn format_epoch_secs_iso_formats_utc() {
        assert_eq!(format_epoch_secs_iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_epoch_secs_iso(1735689600), "2025-01-01T00:00:00Z");
    }

    #[test]
    fn recent_billing_periods_wraps_across_years() {
        let periods = recent_billing_periods((2026, 2, 15), 4);
        assert_eq!(periods, vec![(2026, 2), (2026, 1), (2025, 12), (2025, 11)]);
    }
}
