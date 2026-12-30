use crate::aws_client::{build_sdk_config, format_aws_err};
use crate::cost::format_epoch_secs_iso;
use aws_sdk_route53domains::types::{
    Consent, ContactDetail, ContactType, CountryCode, ListOperationsSortAttributeName, SortOrder,
};
use aws_sdk_route53domains::Client as Route53DomainsClient;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use tokio::task::JoinSet;

const POPULAR_TLDS: [&str; 9] = ["com", "io", "ai", "dev", "app", "net", "org", "co", "de"];

const COMPOUND_TLDS: [&str; 12] = [
    "co.uk", "org.uk", "me.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp", "com.br",
    "com.mx", "com.sg", "co.za",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainPriceInfoDto {
    pub tld: String,
    pub registration_price: Option<f64>,
    pub renewal_price: Option<f64>,
    pub transfer_price: Option<f64>,
    pub restoration_price: Option<f64>,
    pub change_ownership_price: Option<f64>,
    pub currency: String,
    pub price_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainSuggestionItemDto {
    pub domain_name: String,
    pub tld: String,
    pub availability: String,
    pub available: bool,
    pub registration_price: Option<f64>,
    pub renewal_price: Option<f64>,
    pub currency: String,
    pub price_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainCheckResultDto {
    pub query: String,
    pub domain_name: String,
    pub tld: String,
    pub availability: String,
    pub available: bool,
    pub availability_message: String,
    pub price: Option<DomainPriceInfoDto>,
    pub suggestions: Vec<DomainSuggestionItemDto>,
    pub suggestions_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisteredDomainItemDto {
    pub domain_name: String,
    pub auto_renew: bool,
    pub transfer_lock: bool,
    pub expiry: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainOperationItemDto {
    pub operation_id: String,
    pub domain_name: String,
    pub operation_type: String,
    pub status: String,
    pub status_flag: String,
    pub message: String,
    pub submitted_date: String,
    pub last_updated_date: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisteredDomainsOverviewDto {
    pub domains: Vec<RegisteredDomainItemDto>,
    pub operations: Vec<DomainOperationItemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainContactDto {
    pub first_name: String,
    pub last_name: String,
    pub contact_type: String,
    pub organization_name: String,
    pub address_line1: String,
    pub address_line2: String,
    pub city: String,
    pub state: String,
    pub country_code: String,
    pub zip_code: String,
    pub phone_number: String,
    pub email: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterDomainInput {
    pub domain_name: String,
    pub duration_in_years: i32,
    pub auto_renew: bool,
    pub privacy_protect: bool,
    pub contact: DomainContactDto,
    pub max_price: Option<f64>,
    pub currency: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterDomainResultDto {
    pub domain_name: String,
    pub operation_id: String,
    pub duration_in_years: i32,
    pub auto_renew: bool,
    pub message: String,
}

pub fn extract_tld(domain: &str) -> String {
    let clean = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    for compound in COMPOUND_TLDS {
        let suffix = format!(".{}", compound);
        if clean.ends_with(&suffix) && clean.len() > suffix.len() {
            return compound.to_string();
        }
    }
    clean
        .rsplit_once('.')
        .map(|(_, tld)| tld.to_string())
        .unwrap_or_default()
}

pub fn normalize_domain_query(raw: &str) -> Result<(String, String, bool), String> {
    let mut s = raw.trim().to_ascii_lowercase();
    if let Some(rest) = s.strip_prefix("https://") {
        s = rest.to_string();
    } else if let Some(rest) = s.strip_prefix("http://") {
        s = rest.to_string();
    }
    if let Some((host, _)) = s.split_once('/') {
        s = host.to_string();
    }
    if let Some((host, _)) = s.split_once('?') {
        s = host.to_string();
    }
    if let Some((host, _)) = s.split_once('#') {
        s = host.to_string();
    }
    s = s.trim_matches('.').trim().to_string();

    if s.is_empty() {
        return Err("Please enter a domain name (e.g. mybrand.com or mybrand).".to_string());
    }

    let was_bare = !s.contains('.');
    let domain = if was_bare { format!("{}.com", s) } else { s };

    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 {
        return Err(format!("Invalid domain name \"{}\".", raw.trim()));
    }
    for label in &labels {
        if label.is_empty() || label.len() > 63 {
            return Err(format!(
                "Invalid domain label \"{}\" in \"{}\". Labels must be 1–63 characters.",
                label, domain
            ));
        }
        if label.starts_with('-') || label.ends_with('-') {
            return Err(format!(
                "Invalid domain label \"{}\" in \"{}\". Labels cannot start or end with a hyphen.",
                label, domain
            ));
        }
        if !label
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        {
            return Err(format!(
                "Invalid character in \"{}\". Use letters a-z, digits 0-9, hyphens, and dots.",
                domain
            ));
        }
    }

    let tld = extract_tld(&domain);
    if tld.is_empty() || tld.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!("Invalid TLD in domain \"{}\".", domain));
    }

    Ok((domain, tld, was_bare))
}

pub fn describe_availability(status: &str) -> String {
    match status {
        "AVAILABLE" => "Available to register via Amazon Route 53.".to_string(),
        "UNAVAILABLE" => "Already registered and unavailable.".to_string(),
        "AVAILABLE_RESERVED" => "Reserved under specific registry conditions.".to_string(),
        "AVAILABLE_PREORDER" => "Available for preorder only.".to_string(),
        "UNAVAILABLE_PREMIUM" => "Unavailable (premium domain not offered via standard registration).".to_string(),
        "UNAVAILABLE_RESTRICTED" => "Restricted or forbidden by the TLD registry.".to_string(),
        "RESERVED" => "Reserved for another registrant or organization.".to_string(),
        "INVALID_NAME_FOR_TLD" => "Domain name violates rules for this TLD.".to_string(),
        "PENDING" => "Registry response delayed — retry in a few seconds.".to_string(),
        "DONT_KNOW" => "Registry could not confirm availability right now — try again shortly.".to_string(),
        other => format!("Registry status: {}", other),
    }
}

/// Validates and normalizes phone numbers into Route 53's required `+<countryCode>.<digits>` format.
pub fn normalize_r53_phone(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Phone number is required (format: +<countryCode>.<number>, e.g. +1.4155551234).".to_string());
    }
    if !trimmed.starts_with('+') {
        return Err(format!(
            "Invalid phone number \"{}\". Must start with '+' followed by country code and dot, e.g. +1.4155551234 or +49.30123456.",
            trimmed
        ));
    }
    let after_plus = &trimmed[1..];
    let (cc, local_raw) = if let Some((c, rest)) = after_plus.split_once('.') {
        (c.trim(), rest)
    } else if let Some(sep_idx) = after_plus.find(|c: char| c.is_whitespace() || c == '-') {
        (&after_plus[..sep_idx], &after_plus[sep_idx + 1..])
    } else {
        return Err(format!(
            "Invalid phone number \"{}\". Include a dot between country code and number, e.g. +1.4155551234 or +49.30123456.",
            trimmed
        ));
    };

    if cc.is_empty() || cc.len() > 3 || !cc.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!(
            "Invalid country calling code \"+{}\" in phone number.",
            cc
        ));
    }
    let local_digits: String = local_raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if local_digits.len() < 4 || local_digits.len() > 20 {
        return Err(format!(
            "Invalid local phone digits in \"{}\". Expected 4–20 digits after country code.",
            trimmed
        ));
    }
    let formatted = format!("+{}.{}", cc, local_digits);
    if formatted.len() > 30 {
        return Err("Phone number exceeds Route 53's 30-character maximum.".to_string());
    }
    Ok(formatted)
}

fn validate_and_build_contact(contact: &DomainContactDto) -> Result<ContactDetail, String> {
    let first = contact.first_name.trim();
    let last = contact.last_name.trim();
    let addr1 = contact.address_line1.trim();
    let city = contact.city.trim();
    let zip = contact.zip_code.trim();
    let email = contact.email.trim();
    let cc_upper = contact.country_code.trim().to_ascii_uppercase();
    let ctype_upper = contact.contact_type.trim().to_ascii_uppercase();

    if first.is_empty() {
        return Err("Registrant first name is required.".to_string());
    }
    if last.is_empty() {
        return Err("Registrant last name is required.".to_string());
    }
    if addr1.is_empty() {
        return Err("Street address (Address Line 1) is required.".to_string());
    }
    if city.is_empty() {
        return Err("City is required.".to_string());
    }
    if cc_upper.len() != 2 || !cc_upper.chars().all(|c| c.is_ascii_uppercase()) {
        return Err("Country code must be a 2-letter ISO code (e.g. US, DE, GB).".to_string());
    }
    if zip.is_empty() {
        return Err("Postal / ZIP code is required.".to_string());
    }
    if !email.contains('@') || !email.contains('.') || email.contains(char::is_whitespace) {
        return Err(format!("Invalid registrant email address \"{}\".", email));
    }

    let contact_type = match ctype_upper.as_str() {
        "" | "PERSON" => ContactType::Person,
        "COMPANY" => ContactType::Company,
        "ASSOCIATION" => ContactType::Association,
        "PUBLIC_BODY" => ContactType::PublicBody,
        "RESELLER" => ContactType::Reseller,
        other => {
            return Err(format!(
                "Invalid contact type \"{}\". Use PERSON, COMPANY, ASSOCIATION, or PUBLIC_BODY.",
                other
            ))
        }
    };

    let org = contact.organization_name.trim();
    if contact_type == ContactType::Company && org.is_empty() {
        return Err("Organization name is required when contact type is COMPANY.".to_string());
    }

    let phone = normalize_r53_phone(&contact.phone_number)?;

    let mut builder = ContactDetail::builder()
        .first_name(first)
        .last_name(last)
        .contact_type(contact_type)
        .address_line1(addr1)
        .city(city)
        .country_code(CountryCode::from(cc_upper.as_str()))
        .zip_code(zip)
        .phone_number(phone)
        .email(email);

    if !org.is_empty() {
        builder = builder.organization_name(org);
    }
    if !contact.address_line2.trim().is_empty() {
        builder = builder.address_line2(contact.address_line2.trim());
    }
    if !contact.state.trim().is_empty() {
        builder = builder.state(contact.state.trim());
    }

    Ok(builder.build())
}

async fn fetch_single_tld_price(
    client: &Route53DomainsClient,
    tld: &str,
) -> Option<DomainPriceInfoDto> {
    let clean_tld = tld.trim().trim_start_matches('.').to_ascii_lowercase();
    if clean_tld.is_empty() {
        return None;
    }
    let resp = client.list_prices().tld(&clean_tld).send().await.ok()?;
    let p = resp.prices().first()?;
    let currency = p
        .registration_price()
        .or_else(|| p.renewal_price())
        .map(|pwc| pwc.currency().to_string())
        .unwrap_or_else(|| "USD".to_string());
    let price_type = p
        .registration_price()
        .and_then(|pwc| pwc.price_type())
        .map(|pt| pt.as_str().to_string())
        .unwrap_or_else(|| "STANDARD".to_string());

    Some(DomainPriceInfoDto {
        tld: p
            .name()
            .map(|n| n.to_string())
            .unwrap_or(clean_tld),
        registration_price: p.registration_price().map(|x| x.price()),
        renewal_price: p.renewal_price().map(|x| x.price()),
        transfer_price: p.transfer_price().map(|x| x.price()),
        restoration_price: p.restoration_price().map(|x| x.price()),
        change_ownership_price: p.change_ownership_price().map(|x| x.price()),
        currency,
        price_type,
    })
}

pub async fn check_domain(
    profile: &str,
    query: &str,
    include_suggestions: bool,
    only_available: bool,
    suggestion_count: Option<i32>,
) -> Result<DomainCheckResultDto, String> {
    let (domain_name, tld, was_bare) = normalize_domain_query(query)?;
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Route53DomainsClient::new(&config);

    // 1. Check primary domain availability + TLD prices in parallel
    let avail_fut = client
        .check_domain_availability()
        .domain_name(&domain_name)
        .send();
    let price_fut = fetch_single_tld_price(&client, &tld);

    let (avail_res, tld_price_opt) = tokio::join!(avail_fut, price_fut);
    let avail_resp = avail_res.map_err(|e| {
        format!(
            "Failed checking availability for \"{}\": {}",
            domain_name,
            format_aws_err(&e)
        )
    })?;

    let availability = avail_resp
        .availability()
        .map(|a| a.as_str().to_string())
        .unwrap_or_else(|| "DONT_KNOW".to_string());
    let available = availability == "AVAILABLE";
    let availability_message = describe_availability(&availability);

    // Merge domain-specific price (supports REGISTRY_PREMIUM!) with TLD standard rates
    let primary_price = match (tld_price_opt, avail_resp.price()) {
        (Some(mut tp), Some(dp)) => {
            tp.registration_price = Some(dp.price());
            if !dp.currency().is_empty() {
                tp.currency = dp.currency().to_string();
            }
            if let Some(pt) = dp.price_type() {
                tp.price_type = pt.as_str().to_string();
            }
            Some(tp)
        }
        (Some(tp), None) => Some(tp),
        (None, Some(dp)) => Some(DomainPriceInfoDto {
            tld: tld.clone(),
            registration_price: Some(dp.price()),
            renewal_price: None,
            transfer_price: None,
            restoration_price: None,
            change_ownership_price: None,
            currency: dp.currency().to_string(),
            price_type: dp
                .price_type()
                .map(|pt| pt.as_str().to_string())
                .unwrap_or_else(|| "STANDARD".to_string()),
        }),
        (None, None) => None,
    };

    let mut suggestions: Vec<DomainSuggestionItemDto> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    seen.insert(domain_name.clone());
    let mut suggestions_warning: Option<String> = None;

    // 2. If user typed a bare name (no TLD), check popular TLDs in parallel
    if was_bare {
        let base_label = domain_name
            .strip_suffix(".com")
            .unwrap_or(&domain_name)
            .to_string();
        let mut set = JoinSet::new();
        for pop_tld in POPULAR_TLDS {
            if pop_tld == "com" {
                continue;
            }
            let cand = format!("{}.{}", base_label, pop_tld);
            let tld_str = pop_tld.to_string();
            let c = client.clone();
            set.spawn(async move {
                let res = c
                    .check_domain_availability()
                    .domain_name(&cand)
                    .send()
                    .await;
                (cand, tld_str, res)
            });
        }
        while let Some(joined) = set.join_next().await {
            if let Ok((cand, tld_str, Ok(resp))) = joined {
                let av = resp
                    .availability()
                    .map(|a| a.as_str().to_string())
                    .unwrap_or_else(|| "DONT_KNOW".to_string());
                let is_avail = av == "AVAILABLE";
                if only_available && !is_avail {
                    continue;
                }
                if seen.insert(cand.clone()) {
                    let dp = resp.price();
                    suggestions.push(DomainSuggestionItemDto {
                        domain_name: cand,
                        tld: tld_str,
                        availability: av,
                        available: is_avail,
                        registration_price: dp.map(|p| p.price()),
                        renewal_price: None,
                        currency: dp
                            .map(|p| p.currency().to_string())
                            .unwrap_or_else(|| "USD".to_string()),
                        price_type: dp
                            .and_then(|p| p.price_type())
                            .map(|pt| pt.as_str().to_string())
                            .unwrap_or_else(|| "STANDARD".to_string()),
                    });
                }
            }
        }
    }

    // 3. Fetch AWS Route 53 GetDomainSuggestions
    if include_suggestions {
        let count = suggestion_count.unwrap_or(12).clamp(1, 25);
        match client
            .get_domain_suggestions()
            .domain_name(&domain_name)
            .suggestion_count(count)
            .only_available(only_available)
            .send()
            .await
        {
            Ok(resp) => {
                for item in resp.suggestions_list() {
                    let name = match item.domain_name() {
                        Some(n) if !n.trim().is_empty() => n.trim().to_ascii_lowercase(),
                        _ => continue,
                    };
                    if !seen.insert(name.clone()) {
                        continue;
                    }
                    let av = item.availability().unwrap_or("AVAILABLE").to_string();
                    let is_avail = av == "AVAILABLE";
                    let item_tld = extract_tld(&name);
                    let dp = item.price();
                    suggestions.push(DomainSuggestionItemDto {
                        domain_name: name,
                        tld: item_tld,
                        availability: av,
                        available: is_avail,
                        registration_price: dp.map(|p| p.price()),
                        renewal_price: None,
                        currency: dp
                            .map(|p| p.currency().to_string())
                            .unwrap_or_else(|| "USD".to_string()),
                        price_type: dp
                            .and_then(|p| p.price_type())
                            .map(|pt| pt.as_str().to_string())
                            .unwrap_or_else(|| "STANDARD".to_string()),
                    });
                }
            }
            Err(e) => {
                suggestions_warning = Some(format!(
                    "Domain suggestions unavailable: {}",
                    format_aws_err(&e)
                ));
            }
        }
    }

    // 4. Enrich suggestions with TLD pricing (registration + renewal) in parallel
    let mut price_map: HashMap<String, DomainPriceInfoDto> = HashMap::new();
    if let Some(ref pp) = primary_price {
        price_map.insert(pp.tld.clone(), pp.clone());
    }

    let missing_tlds: HashSet<String> = suggestions
        .iter()
        .map(|s| s.tld.clone())
        .filter(|t| !t.is_empty() && !price_map.contains_key(t))
        .collect();

    if !missing_tlds.is_empty() {
        let mut price_set = JoinSet::new();
        for mt in missing_tlds {
            let c = client.clone();
            price_set.spawn(async move {
                let info = fetch_single_tld_price(&c, &mt).await;
                (mt, info)
            });
        }
        while let Some(joined) = price_set.join_next().await {
            if let Ok((mt, Some(info))) = joined {
                price_map.insert(mt, info);
            }
        }
    }

    for s in &mut suggestions {
        if let Some(tp) = price_map.get(&s.tld) {
            if s.registration_price.is_none() {
                s.registration_price = tp.registration_price;
                s.currency = tp.currency.clone();
                if s.price_type.is_empty() {
                    s.price_type = tp.price_type.clone();
                }
            }
            s.renewal_price = tp.renewal_price;
        }
    }

    // Sort: available first, then popular TLDs / alphabetical
    suggestions.sort_by(|a, b| {
        b.available
            .cmp(&a.available)
            .then_with(|| a.domain_name.cmp(&b.domain_name))
    });

    Ok(DomainCheckResultDto {
        query: query.trim().to_string(),
        domain_name,
        tld,
        availability,
        available,
        availability_message,
        price: primary_price,
        suggestions,
        suggestions_warning,
    })
}

pub async fn list_tld_prices(
    profile: &str,
    tld_filter: Option<&str>,
) -> Result<Vec<DomainPriceInfoDto>, String> {
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Route53DomainsClient::new(&config);

    let clean_filter = tld_filter
        .map(|f| f.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|f| !f.is_empty());

    let mut all_prices: Vec<DomainPriceInfoDto> = Vec::new();
    let mut marker: Option<String> = None;

    for _ in 0..20 {
        let mut req = client.list_prices().max_items(100);
        if let Some(ref tld) = clean_filter {
            req = req.tld(tld);
        }
        if let Some(ref m) = marker {
            req = req.marker(m);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("Failed to load Route 53 TLD prices: {}", format_aws_err(&e)))?;

        for p in resp.prices() {
            let name = p.name().unwrap_or("").to_string();
            if name.is_empty() {
                continue;
            }
            let currency = p
                .registration_price()
                .or_else(|| p.renewal_price())
                .map(|pwc| pwc.currency().to_string())
                .unwrap_or_else(|| "USD".to_string());
            let price_type = p
                .registration_price()
                .and_then(|pwc| pwc.price_type())
                .map(|pt| pt.as_str().to_string())
                .unwrap_or_else(|| "STANDARD".to_string());

            all_prices.push(DomainPriceInfoDto {
                tld: name,
                registration_price: p.registration_price().map(|x| x.price()),
                renewal_price: p.renewal_price().map(|x| x.price()),
                transfer_price: p.transfer_price().map(|x| x.price()),
                restoration_price: p.restoration_price().map(|x| x.price()),
                change_ownership_price: p.change_ownership_price().map(|x| x.price()),
                currency,
                price_type,
            });
        }

        match resp.next_page_marker() {
            Some(m) if !m.is_empty() => marker = Some(m.to_string()),
            _ => break,
        }
    }

    all_prices.sort_by(|a, b| a.tld.cmp(&b.tld));
    Ok(all_prices)
}

pub async fn list_registered_domains(profile: &str) -> Result<RegisteredDomainsOverviewDto, String> {
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Route53DomainsClient::new(&config);

    let mut domains: Vec<RegisteredDomainItemDto> = Vec::new();
    let mut marker: Option<String> = None;
    for _ in 0..10 {
        let mut req = client.list_domains().max_items(100);
        if let Some(ref m) = marker {
            req = req.marker(m);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("Failed to load registered domains: {}", format_aws_err(&e)))?;

        for d in resp.domains() {
            domains.push(RegisteredDomainItemDto {
                domain_name: d.domain_name().unwrap_or("-").to_string(),
                auto_renew: d.auto_renew().unwrap_or(false),
                transfer_lock: d.transfer_lock().unwrap_or(false),
                expiry: d
                    .expiry()
                    .map(|dt| format_epoch_secs_iso(dt.secs()))
                    .unwrap_or_else(|| "-".to_string()),
            });
        }
        match resp.next_page_marker() {
            Some(m) if !m.is_empty() => marker = Some(m.to_string()),
            _ => break,
        }
    }
    domains.sort_by(|a, b| a.domain_name.cmp(&b.domain_name));

    let mut operations: Vec<DomainOperationItemDto> = Vec::new();
    if let Ok(op_resp) = client
        .list_operations()
        .sort_by(ListOperationsSortAttributeName::SubmittedDate)
        .sort_order(SortOrder::Desc)
        .max_items(25)
        .send()
        .await
    {
        for op in op_resp.operations() {
            operations.push(DomainOperationItemDto {
                operation_id: op.operation_id().unwrap_or("-").to_string(),
                domain_name: op.domain_name().unwrap_or("-").to_string(),
                operation_type: op
                    .r#type()
                    .map(|t| t.as_str().to_string())
                    .unwrap_or_else(|| "-".to_string()),
                status: op
                    .status()
                    .map(|s| s.as_str().to_string())
                    .unwrap_or_else(|| "-".to_string()),
                status_flag: op
                    .status_flag()
                    .map(|sf| sf.as_str().to_string())
                    .unwrap_or_default(),
                message: op.message().unwrap_or("").to_string(),
                submitted_date: op
                    .submitted_date()
                    .map(|dt| format_epoch_secs_iso(dt.secs()))
                    .unwrap_or_else(|| "-".to_string()),
                last_updated_date: op
                    .last_updated_date()
                    .map(|dt| format_epoch_secs_iso(dt.secs()))
                    .unwrap_or_else(|| "-".to_string()),
            });
        }
    }

    Ok(RegisteredDomainsOverviewDto {
        domains,
        operations,
    })
}

pub async fn get_domain_contact_template(
    profile: &str,
    domain_name: &str,
) -> Result<DomainContactDto, String> {
    let clean = domain_name.trim().to_ascii_lowercase();
    if clean.is_empty() {
        return Err("Domain name is required.".to_string());
    }
    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Route53DomainsClient::new(&config);

    let resp = client
        .get_domain_detail()
        .domain_name(&clean)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Failed to load contact details from \"{}\": {}",
                clean,
                format_aws_err(&e)
            )
        })?;

    let c = resp
        .registrant_contact()
        .or_else(|| resp.admin_contact())
        .ok_or_else(|| format!("No contact details found on domain \"{}\".", clean))?;

    Ok(DomainContactDto {
        first_name: c.first_name().unwrap_or("").to_string(),
        last_name: c.last_name().unwrap_or("").to_string(),
        contact_type: c
            .contact_type()
            .map(|t| t.as_str().to_string())
            .unwrap_or_else(|| "PERSON".to_string()),
        organization_name: c.organization_name().unwrap_or("").to_string(),
        address_line1: c.address_line1().unwrap_or("").to_string(),
        address_line2: c.address_line2().unwrap_or("").to_string(),
        city: c.city().unwrap_or("").to_string(),
        state: c.state().unwrap_or("").to_string(),
        country_code: c
            .country_code()
            .map(|cc| cc.as_str().to_string())
            .unwrap_or_else(|| "US".to_string()),
        zip_code: c.zip_code().unwrap_or("").to_string(),
        phone_number: c.phone_number().unwrap_or("").to_string(),
        email: c.email().unwrap_or("").to_string(),
    })
}

pub async fn register_domain(
    profile: &str,
    input: RegisterDomainInput,
) -> Result<RegisterDomainResultDto, String> {
    let (domain_name, _, _) = normalize_domain_query(&input.domain_name)?;
    if !(1..=10).contains(&input.duration_in_years) {
        return Err("Registration duration must be between 1 and 10 years.".to_string());
    }

    let contact = validate_and_build_contact(&input.contact)?;

    let config = build_sdk_config(profile, Some("us-east-1")).await?;
    let client = Route53DomainsClient::new(&config);

    let mut req = client
        .register_domain()
        .domain_name(&domain_name)
        .duration_in_years(input.duration_in_years)
        .auto_renew(input.auto_renew)
        .admin_contact(contact.clone())
        .registrant_contact(contact.clone())
        .tech_contact(contact)
        .privacy_protect_admin_contact(input.privacy_protect)
        .privacy_protect_registrant_contact(input.privacy_protect)
        .privacy_protect_tech_contact(input.privacy_protect);

    if let Some(max_price) = input.max_price {
        if max_price > 0.0 {
            let currency = input
                .currency
                .as_deref()
                .map(|c| c.trim())
                .filter(|c| !c.is_empty())
                .unwrap_or("USD");
            let consent = Consent::builder()
                .max_price(max_price)
                .currency(currency)
                .build()
                .map_err(|e| format!("Invalid price consent: {}", e))?;
            req = req.consent(consent);
        }
    }

    let resp = req.send().await.map_err(|e| {
        format!(
            "Failed to register domain \"{}\": {}",
            domain_name,
            format_aws_err(&e)
        )
    })?;

    let operation_id = resp.operation_id().unwrap_or("").to_string();

    Ok(RegisterDomainResultDto {
        domain_name: domain_name.clone(),
        operation_id: operation_id.clone(),
        duration_in_years: input.duration_in_years,
        auto_renew: input.auto_renew,
        message: format!(
            "Submitted registration for \"{}\" ({} yr{}, auto-renew {}). Operation ID: {}. Route 53 will also create a hosted zone once registration completes.",
            domain_name,
            input.duration_in_years,
            if input.duration_in_years == 1 { "" } else { "s" },
            if input.auto_renew { "ON" } else { "OFF" },
            operation_id
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_domain_query_handles_urls_bare_names_and_compound_tlds() {
        assert_eq!(
            normalize_domain_query("  https://MyCoolApp.DEV/path?x=1 ").unwrap(),
            ("mycoolapp.dev".to_string(), "dev".to_string(), false)
        );
        assert_eq!(
            normalize_domain_query("acmecloud").unwrap(),
            ("acmecloud.com".to_string(), "com".to_string(), true)
        );
        assert_eq!(
            normalize_domain_query("shop.co.uk.").unwrap(),
            ("shop.co.uk".to_string(), "co.uk".to_string(), false)
        );
        assert!(normalize_domain_query("").is_err());
        assert!(normalize_domain_query("-bad.com").is_err());
        assert!(normalize_domain_query("bad..com").is_err());
        assert!(normalize_domain_query("bad_domain.com").is_err());
    }

    #[test]
    fn normalize_r53_phone_accepts_and_converts_formats() {
        assert_eq!(normalize_r53_phone("+1.4155551234").unwrap(), "+1.4155551234");
        assert_eq!(normalize_r53_phone("+49 30 1234-5678").unwrap(), "+49.3012345678");
        assert_eq!(normalize_r53_phone("+1 (415) 555-1234").unwrap(), "+1.4155551234");
        assert!(normalize_r53_phone("4155551234").is_err());
        assert!(normalize_r53_phone("+4930123456").is_err());
        assert!(normalize_r53_phone("+49.12").is_err());
    }

    #[test]
    fn validate_contact_requires_company_org_and_valid_fields() {
        let mut contact = DomainContactDto {
            first_name: "Ada".to_string(),
            last_name: "Lovelace".to_string(),
            contact_type: "COMPANY".to_string(),
            organization_name: "".to_string(),
            address_line1: "123 Main St".to_string(),
            address_line2: "".to_string(),
            city: "Berlin".to_string(),
            state: "BE".to_string(),
            country_code: "de".to_string(),
            zip_code: "10115".to_string(),
            phone_number: "+49 30 1234567".to_string(),
            email: "ada@example.com".to_string(),
        };
        assert!(validate_and_build_contact(&contact).is_err());
        contact.organization_name = "Acme GmbH".to_string();
        let built = validate_and_build_contact(&contact).unwrap();
        assert_eq!(built.phone_number(), Some("+49.301234567"));
        assert_eq!(built.country_code(), Some(&CountryCode::De));
    }
}
