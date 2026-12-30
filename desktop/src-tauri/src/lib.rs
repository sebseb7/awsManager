mod aws_client;
mod cost;
mod domain_tester;
mod ec2;
mod iam;
mod iot_webhooks;
mod notifications;
mod profiles;
mod route53;
mod s3;
mod ses;
mod ses_receiving;
mod ses_smtp;

use cost::{
    CostOverviewDto, DownloadedInvoicePdfDto, InvoicesOverviewDto, ServiceCostDetailDto,
};
use domain_tester::{
    DomainCheckResultDto, DomainContactDto, DomainPriceInfoDto, RegisterDomainInput,
    RegisterDomainResultDto, RegisteredDomainsOverviewDto,
};
use ec2::{AddRuleInput, Ec2InstanceDto, ElasticIpDto, InboundRuleDto, SecurityGroupDto};
use iam::{BucketIamUserDto, CreatedIamUserDto};
use iot_webhooks::{
    CreateIotChannelResultDto, CreatedIotDeviceKeyDto, IotDeviceKeyUserDto,
    IotWebhookChannelDto, IotWebhookOverviewDto, WebhookTestInput, WebhookTestResultDto,
};
use notifications::{NotificationDetailDto, NotificationsOverviewDto};
use profiles::{AccountInput, AuthStatus, AwsProfile};
use route53::{DnsRecordDto, HostedZoneDto, RecordInput};
use s3::{BucketCorsDto, BucketDto, S3ObjectDto};
use ses::SesIdentityDto;
use ses_receiving::{
    SesReceiptRuleInput, SesReceiptRuleSetDetailDto, SesReceiptRuleSetSummaryDto,
};
use ses_smtp::{CreatedSesSenderKeyDto, SesSenderKeyUserDto, SmtpTestSendInput};

#[tauri::command]
async fn get_auth_status() -> Result<AuthStatus, String> {
    profiles::get_auth_status()
}

#[tauri::command]
async fn unlock_with_pin(pin: String) -> Result<Vec<AwsProfile>, String> {
    profiles::unlock_with_pin(&pin)
}

#[tauri::command]
async fn lock_auth_session() -> Result<AuthStatus, String> {
    profiles::lock_auth_session()
}

#[tauri::command]
async fn list_profiles() -> Result<Vec<AwsProfile>, String> {
    profiles::get_aws_profiles()
}

#[tauri::command]
async fn add_profile(input: AccountInput) -> Result<Vec<AwsProfile>, String> {
    profiles::add_aws_profile(input)
}

#[tauri::command]
async fn update_profile(original_profile: String, input: AccountInput) -> Result<Vec<AwsProfile>, String> {
    profiles::update_aws_profile(&original_profile, input)
}

#[tauri::command]
async fn remove_profile(profile_name: String) -> Result<Vec<AwsProfile>, String> {
    profiles::remove_aws_profile(&profile_name)
}

#[tauri::command]
async fn list_hosted_zones(profile: String) -> Result<Vec<HostedZoneDto>, String> {
    route53::list_hosted_zones(&profile).await
}

#[tauri::command]
async fn list_dns_records(
    profile: String,
    zone_id: String,
    zone_name: String,
) -> Result<Vec<DnsRecordDto>, String> {
    route53::list_dns_records(&profile, &zone_id, &zone_name).await
}

#[tauri::command]
async fn create_dns_record(
    profile: String,
    zone_id: String,
    zone_name: String,
    record: RecordInput,
) -> Result<(), String> {
    route53::create_dns_record(&profile, &zone_id, &zone_name, record).await
}

#[tauri::command]
async fn delete_dns_record(
    profile: String,
    zone_id: String,
    zone_name: String,
    record: RecordInput,
) -> Result<(), String> {
    route53::delete_dns_record(&profile, &zone_id, &zone_name, record).await
}

#[tauri::command]
async fn list_security_groups(profile: String) -> Result<Vec<SecurityGroupDto>, String> {
    ec2::list_security_groups(&profile).await
}

#[tauri::command]
async fn list_inbound_rules(
    profile: String,
    group_id: String,
) -> Result<Vec<InboundRuleDto>, String> {
    ec2::list_inbound_rules(&profile, &group_id).await
}

#[tauri::command]
async fn add_inbound_rule(
    profile: String,
    group_id: String,
    rule: AddRuleInput,
) -> Result<(), String> {
    ec2::add_inbound_rule(&profile, &group_id, rule).await
}

#[tauri::command]
async fn delete_inbound_rule(
    profile: String,
    group_id: String,
    rule_id: String,
) -> Result<(), String> {
    ec2::delete_inbound_rule(&profile, &group_id, &rule_id).await
}

#[tauri::command]
async fn list_ec2_instances(profile: String) -> Result<Vec<Ec2InstanceDto>, String> {
    ec2::list_ec2_instances(&profile).await
}

#[tauri::command]
async fn reboot_ec2_instance(profile: String, instance_id: String) -> Result<String, String> {
    ec2::reboot_ec2_instance(&profile, &instance_id).await
}

#[tauri::command]
async fn start_ec2_instance(profile: String, instance_id: String) -> Result<String, String> {
    ec2::start_ec2_instance(&profile, &instance_id).await
}

#[tauri::command]
async fn stop_ec2_instance(profile: String, instance_id: String) -> Result<String, String> {
    ec2::stop_ec2_instance(&profile, &instance_id).await
}

#[tauri::command]
async fn set_ec2_reboot_lock(
    profile: String,
    instance_id: String,
    locked: bool,
) -> Result<String, String> {
    ec2::set_ec2_reboot_lock(&profile, &instance_id, locked).await
}

#[tauri::command]
async fn list_elastic_ips(profile: String) -> Result<Vec<ElasticIpDto>, String> {
    ec2::list_elastic_ips(&profile).await
}

#[tauri::command]
async fn allocate_elastic_ip(
    profile: String,
    name: Option<String>,
) -> Result<ElasticIpDto, String> {
    ec2::allocate_elastic_ip(&profile, name).await
}

#[tauri::command]
async fn associate_elastic_ip(
    profile: String,
    allocation_id: String,
    instance_id: String,
) -> Result<String, String> {
    ec2::associate_elastic_ip(&profile, &allocation_id, &instance_id).await
}

#[tauri::command]
async fn disassociate_elastic_ip(
    profile: String,
    association_id: String,
) -> Result<String, String> {
    ec2::disassociate_elastic_ip(&profile, &association_id).await
}

#[tauri::command]
async fn release_elastic_ip(profile: String, allocation_id: String) -> Result<String, String> {
    ec2::release_elastic_ip(&profile, &allocation_id).await
}

#[tauri::command]
async fn update_elastic_ip_reverse_dns(
    profile: String,
    allocation_id: String,
    domain_name: String,
) -> Result<String, String> {
    ec2::update_elastic_ip_reverse_dns(&profile, &allocation_id, &domain_name).await
}

#[tauri::command]
async fn reset_elastic_ip_reverse_dns(
    profile: String,
    allocation_id: String,
) -> Result<String, String> {
    ec2::reset_elastic_ip_reverse_dns(&profile, &allocation_id).await
}

#[tauri::command]
async fn list_buckets(profile: String) -> Result<Vec<BucketDto>, String> {
    s3::list_buckets(&profile).await
}

#[tauri::command]
async fn create_bucket(
    profile: String,
    bucket_name: String,
    region: Option<String>,
) -> Result<String, String> {
    s3::create_bucket(&profile, &bucket_name, region.as_deref()).await
}

#[tauri::command]
async fn delete_bucket(profile: String, bucket_name: String) -> Result<(), String> {
    s3::delete_bucket(&profile, &bucket_name).await
}

#[tauri::command]
async fn list_bucket_objects(
    profile: String,
    bucket_name: String,
    prefix: String,
) -> Result<Vec<S3ObjectDto>, String> {
    s3::list_bucket_objects(&profile, &bucket_name, &prefix).await
}

#[tauri::command]
async fn upload_object(
    profile: String,
    bucket_name: String,
    local_path: String,
    key: String,
) -> Result<String, String> {
    s3::upload_object(&profile, &bucket_name, &local_path, &key).await
}

#[tauri::command]
async fn download_object(
    profile: String,
    bucket_name: String,
    key: String,
    destination_path: String,
) -> Result<String, String> {
    s3::download_object(&profile, &bucket_name, &key, &destination_path).await
}

#[tauri::command]
async fn delete_object(
    profile: String,
    bucket_name: String,
    key: String,
) -> Result<(), String> {
    s3::delete_object(&profile, &bucket_name, &key).await
}

#[tauri::command]
async fn get_bucket_region(profile: String, bucket_name: String) -> Result<String, String> {
    s3::get_bucket_region(&profile, &bucket_name).await
}

#[tauri::command]
async fn set_bucket_cors(
    profile: String,
    bucket_name: String,
    enabled: bool,
) -> Result<BucketCorsDto, String> {
    s3::set_bucket_cors(&profile, &bucket_name, enabled).await
}

#[tauri::command]
async fn create_bucket_iam_users(
    profile: String,
    bucket_name: String,
    access_mode: String,
    custom_user_name: String,
) -> Result<Vec<CreatedIamUserDto>, String> {
    iam::create_bucket_iam_users(&profile, &bucket_name, &access_mode, &custom_user_name).await
}

#[tauri::command]
async fn list_bucket_iam_users(
    profile: String,
    bucket_name: String,
) -> Result<Vec<BucketIamUserDto>, String> {
    iam::list_bucket_iam_users(&profile, &bucket_name).await
}

#[tauri::command]
async fn create_bucket_iam_user(
    profile: String,
    bucket_name: String,
    role: String,
    custom_user_name: String,
) -> Result<CreatedIamUserDto, String> {
    iam::create_bucket_iam_user(&profile, &bucket_name, &role, &custom_user_name).await
}

#[tauri::command]
async fn recreate_bucket_iam_user(
    profile: String,
    bucket_name: String,
    user_name: String,
    role: String,
) -> Result<CreatedIamUserDto, String> {
    iam::recreate_bucket_iam_user(&profile, &bucket_name, &user_name, &role).await
}

#[tauri::command]
async fn revoke_bucket_iam_user(profile: String, user_name: String) -> Result<(), String> {
    iam::revoke_bucket_iam_user(&profile, &user_name).await
}

#[tauri::command]
async fn list_ses_identities(profile: String) -> Result<Vec<SesIdentityDto>, String> {
    ses::list_ses_identities(&profile).await
}

#[tauri::command]
async fn create_ses_identity(profile: String, identity_name: String) -> Result<String, String> {
    ses::create_ses_identity(&profile, &identity_name).await
}

#[tauri::command]
async fn resend_ses_verification_email(
    profile: String,
    identity_name: String,
) -> Result<String, String> {
    ses::resend_ses_verification_email(&profile, &identity_name).await
}

#[tauri::command]
async fn publish_ses_dkim_records(
    profile: String,
    domain: String,
    dkim_tokens: Vec<String>,
) -> Result<String, String> {
    ses::publish_ses_dkim_records(&profile, &domain, dkim_tokens).await
}

#[tauri::command]
async fn publish_ses_mx_record(profile: String, domain: String) -> Result<String, String> {
    ses::publish_ses_mx_record(&profile, &domain).await
}

#[tauri::command]
async fn delete_ses_identity(profile: String, identity_name: String) -> Result<(), String> {
    ses::delete_ses_identity(&profile, &identity_name).await
}

#[tauri::command]
async fn list_ses_sender_keys(
    profile: String,
    identity_name: String,
) -> Result<Vec<SesSenderKeyUserDto>, String> {
    ses_smtp::list_ses_sender_keys(&profile, &identity_name).await
}

#[tauri::command]
async fn create_ses_sender_key(
    profile: String,
    identity_name: String,
    custom_user_name: String,
) -> Result<CreatedSesSenderKeyDto, String> {
    ses_smtp::create_ses_sender_key(&profile, &identity_name, &custom_user_name).await
}

#[tauri::command]
async fn recreate_ses_sender_key(
    profile: String,
    identity_name: String,
    user_name: String,
) -> Result<CreatedSesSenderKeyDto, String> {
    ses_smtp::recreate_ses_sender_key(&profile, &identity_name, &user_name).await
}

#[tauri::command]
async fn revoke_ses_sender_key(profile: String, user_name: String) -> Result<(), String> {
    ses_smtp::revoke_ses_sender_key(&profile, &user_name).await
}

#[tauri::command]
async fn test_ses_smtp_send(input: SmtpTestSendInput) -> Result<String, String> {
    ses_smtp::test_ses_smtp_send(input).await
}

#[tauri::command]
async fn list_ses_receipt_rule_sets(
    profile: String,
) -> Result<Vec<SesReceiptRuleSetSummaryDto>, String> {
    ses_receiving::list_ses_receipt_rule_sets(&profile).await
}

#[tauri::command]
async fn describe_ses_receipt_rule_set(
    profile: String,
    rule_set_name: String,
) -> Result<SesReceiptRuleSetDetailDto, String> {
    ses_receiving::describe_ses_receipt_rule_set(&profile, &rule_set_name).await
}

#[tauri::command]
async fn create_ses_receipt_rule_set(
    profile: String,
    rule_set_name: String,
    set_active: bool,
) -> Result<String, String> {
    ses_receiving::create_ses_receipt_rule_set(&profile, &rule_set_name, set_active).await
}

#[tauri::command]
async fn set_active_ses_receipt_rule_set(
    profile: String,
    rule_set_name: Option<String>,
) -> Result<String, String> {
    ses_receiving::set_active_ses_receipt_rule_set(&profile, rule_set_name.as_deref()).await
}

#[tauri::command]
async fn delete_ses_receipt_rule_set(
    profile: String,
    rule_set_name: String,
) -> Result<String, String> {
    ses_receiving::delete_ses_receipt_rule_set(&profile, &rule_set_name).await
}

#[tauri::command]
async fn create_ses_receipt_rule(
    profile: String,
    rule_set_name: String,
    input: SesReceiptRuleInput,
) -> Result<String, String> {
    ses_receiving::create_ses_receipt_rule(&profile, &rule_set_name, input).await
}

#[tauri::command]
async fn update_ses_receipt_rule(
    profile: String,
    rule_set_name: String,
    input: SesReceiptRuleInput,
) -> Result<String, String> {
    ses_receiving::update_ses_receipt_rule(&profile, &rule_set_name, input).await
}

#[tauri::command]
async fn toggle_ses_receipt_rule(
    profile: String,
    rule_set_name: String,
    rule_name: String,
    enabled: bool,
) -> Result<String, String> {
    ses_receiving::toggle_ses_receipt_rule(&profile, &rule_set_name, &rule_name, enabled).await
}

#[tauri::command]
async fn delete_ses_receipt_rule(
    profile: String,
    rule_set_name: String,
    rule_name: String,
) -> Result<String, String> {
    ses_receiving::delete_ses_receipt_rule(&profile, &rule_set_name, &rule_name).await
}

#[tauri::command]
async fn reorder_ses_receipt_rule_set(
    profile: String,
    rule_set_name: String,
    rule_names: Vec<String>,
) -> Result<String, String> {
    ses_receiving::reorder_ses_receipt_rule_set(&profile, &rule_set_name, rule_names).await
}

#[tauri::command]
async fn ensure_ses_s3_bucket_policy(
    profile: String,
    bucket_name: String,
) -> Result<String, String> {
    ses_receiving::ensure_ses_s3_bucket_policy(&profile, &bucket_name).await
}

#[tauri::command]
async fn upgrade_ses_forwarder_runtime(
    profile: String,
    function_name: String,
) -> Result<String, String> {
    ses_receiving::upgrade_ses_forwarder_runtime(&profile, &function_name).await
}

#[tauri::command]
async fn get_iot_webhook_overview(profile: String) -> Result<IotWebhookOverviewDto, String> {
    iot_webhooks::get_iot_webhook_overview(&profile).await
}

#[tauri::command]
async fn create_iot_webhook_channel(
    profile: String,
    channel_id: String,
    create_initial_key: bool,
    custom_user_name: String,
) -> Result<CreateIotChannelResultDto, String> {
    iot_webhooks::create_iot_webhook_channel(
        &profile,
        &channel_id,
        create_initial_key,
        &custom_user_name,
    )
    .await
}

#[tauri::command]
async fn rotate_iot_webhook_secret(
    profile: String,
    channel_id: String,
) -> Result<IotWebhookChannelDto, String> {
    iot_webhooks::rotate_iot_webhook_secret(&profile, &channel_id).await
}

#[tauri::command]
async fn delete_iot_webhook_channel(profile: String, channel_id: String) -> Result<(), String> {
    iot_webhooks::delete_iot_webhook_channel(&profile, &channel_id).await
}

#[tauri::command]
async fn update_iot_stage_throttling(
    profile: String,
    rate_limit: f64,
    burst_limit: i32,
) -> Result<(), String> {
    iot_webhooks::update_iot_stage_throttling(&profile, rate_limit, burst_limit).await
}

#[tauri::command]
async fn list_iot_device_keys(
    profile: String,
    channel_id: String,
) -> Result<Vec<IotDeviceKeyUserDto>, String> {
    iot_webhooks::list_iot_device_keys(&profile, &channel_id).await
}

#[tauri::command]
async fn create_iot_device_key(
    profile: String,
    channel_id: String,
    custom_user_name: String,
) -> Result<CreatedIotDeviceKeyDto, String> {
    iot_webhooks::create_iot_device_key(&profile, &channel_id, &custom_user_name).await
}

#[tauri::command]
async fn recreate_iot_device_key(
    profile: String,
    channel_id: String,
    user_name: String,
) -> Result<CreatedIotDeviceKeyDto, String> {
    iot_webhooks::recreate_iot_device_key(&profile, &channel_id, &user_name).await
}

#[tauri::command]
async fn revoke_iot_device_key(profile: String, user_name: String) -> Result<(), String> {
    iot_webhooks::revoke_iot_device_key(&profile, &user_name).await
}

#[tauri::command]
async fn send_test_iot_webhook(input: WebhookTestInput) -> Result<WebhookTestResultDto, String> {
    iot_webhooks::send_test_iot_webhook(input).await
}

#[tauri::command]
async fn decommission_iot_security_warning(
    profile: String,
    kind: String,
    resource_id: String,
) -> Result<String, String> {
    iot_webhooks::decommission_iot_security_warning(&profile, &kind, &resource_id).await
}

#[tauri::command]
async fn get_cost_overview(
    profile: String,
    period: String,
    group_by: String,
    custom_start: Option<String>,
    custom_end: Option<String>,
) -> Result<CostOverviewDto, String> {
    cost::get_cost_overview(
        &profile,
        &period,
        &group_by,
        custom_start.as_deref(),
        custom_end.as_deref(),
    )
    .await
}

#[tauri::command]
async fn get_service_cost_details(
    profile: String,
    service_name: String,
    start_date: String,
    end_date: String,
) -> Result<ServiceCostDetailDto, String> {
    cost::get_service_cost_details(&profile, &service_name, &start_date, &end_date).await
}

#[tauri::command]
async fn list_invoices(profile: String) -> Result<InvoicesOverviewDto, String> {
    cost::list_invoices(&profile).await
}

#[tauri::command]
async fn download_invoice_pdf(
    profile: String,
    invoice_id: String,
    destination_path: String,
) -> Result<DownloadedInvoicePdfDto, String> {
    cost::download_invoice_pdf(&profile, &invoice_id, &destination_path).await
}

#[tauri::command]
async fn check_domain(
    profile: String,
    query: String,
    include_suggestions: bool,
    only_available: bool,
    suggestion_count: Option<i32>,
) -> Result<DomainCheckResultDto, String> {
    domain_tester::check_domain(
        &profile,
        &query,
        include_suggestions,
        only_available,
        suggestion_count,
    )
    .await
}

#[tauri::command]
async fn list_tld_prices(
    profile: String,
    tld_filter: Option<String>,
) -> Result<Vec<DomainPriceInfoDto>, String> {
    domain_tester::list_tld_prices(&profile, tld_filter.as_deref()).await
}

#[tauri::command]
async fn list_registered_domains(
    profile: String,
) -> Result<RegisteredDomainsOverviewDto, String> {
    domain_tester::list_registered_domains(&profile).await
}

#[tauri::command]
async fn get_domain_contact_template(
    profile: String,
    domain_name: String,
) -> Result<DomainContactDto, String> {
    domain_tester::get_domain_contact_template(&profile, &domain_name).await
}

#[tauri::command]
async fn register_domain(
    profile: String,
    input: RegisterDomainInput,
) -> Result<RegisterDomainResultDto, String> {
    domain_tester::register_domain(&profile, input).await
}

#[tauri::command]
async fn list_notifications(
    profile: String,
    max_items: Option<i32>,
) -> Result<NotificationsOverviewDto, String> {
    notifications::list_notifications(&profile, max_items).await
}

#[tauri::command]
async fn get_notification_detail(
    profile: String,
    arn: String,
    category: String,
    hub_region: Option<String>,
) -> Result<NotificationDetailDto, String> {
    notifications::get_notification_detail(&profile, &arn, &category, hub_region.as_deref()).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_auth_status,
            unlock_with_pin,
            lock_auth_session,
            list_profiles,
            add_profile,
            update_profile,
            remove_profile,
            list_hosted_zones,
            list_dns_records,
            create_dns_record,
            delete_dns_record,
            list_security_groups,
            list_inbound_rules,
            add_inbound_rule,
            delete_inbound_rule,
            list_ec2_instances,
            reboot_ec2_instance,
            start_ec2_instance,
            stop_ec2_instance,
            set_ec2_reboot_lock,
            list_elastic_ips,
            allocate_elastic_ip,
            associate_elastic_ip,
            disassociate_elastic_ip,
            release_elastic_ip,
            update_elastic_ip_reverse_dns,
            reset_elastic_ip_reverse_dns,
            list_buckets,
            create_bucket,
            delete_bucket,
            list_bucket_objects,
            upload_object,
            download_object,
            delete_object,
            get_bucket_region,
            set_bucket_cors,
            create_bucket_iam_users,
            list_bucket_iam_users,
            create_bucket_iam_user,
            recreate_bucket_iam_user,
            revoke_bucket_iam_user,
            list_ses_identities,
            create_ses_identity,
            resend_ses_verification_email,
            publish_ses_dkim_records,
            publish_ses_mx_record,
            delete_ses_identity,
            list_ses_sender_keys,
            create_ses_sender_key,
            recreate_ses_sender_key,
            revoke_ses_sender_key,
            test_ses_smtp_send,
            list_ses_receipt_rule_sets,
            describe_ses_receipt_rule_set,
            create_ses_receipt_rule_set,
            set_active_ses_receipt_rule_set,
            delete_ses_receipt_rule_set,
            create_ses_receipt_rule,
            update_ses_receipt_rule,
            toggle_ses_receipt_rule,
            delete_ses_receipt_rule,
            reorder_ses_receipt_rule_set,
            ensure_ses_s3_bucket_policy,
            upgrade_ses_forwarder_runtime,
            get_iot_webhook_overview,
            create_iot_webhook_channel,
            rotate_iot_webhook_secret,
            delete_iot_webhook_channel,
            update_iot_stage_throttling,
            list_iot_device_keys,
            create_iot_device_key,
            recreate_iot_device_key,
            revoke_iot_device_key,
            send_test_iot_webhook,
            decommission_iot_security_warning,
            get_cost_overview,
            get_service_cost_details,
            list_invoices,
            download_invoice_pdf,
            check_domain,
            list_tld_prices,
            list_registered_domains,
            get_domain_contact_template,
            register_domain,
            list_notifications,
            get_notification_detail
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
