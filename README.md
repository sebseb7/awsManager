# AWS Manager

[![CI Build](https://github.com/sebseb7/awsManager/actions/workflows/ci.yml/badge.svg)](https://github.com/sebseb7/awsManager/actions/workflows/ci.yml)
[![Release Desktop App](https://github.com/sebseb7/awsManager/actions/workflows/release.yml/badge.svg)](https://github.com/sebseb7/awsManager/actions/workflows/release.yml)

**Download Desktop App (v3.1.0):**
- **macOS (Apple Silicon `.dmg`):** [AWS Manager_3.1.0_aarch64.dmg](https://github.com/sebseb7/awsManager/releases/download/v3.1.0/AWS.Manager_3.1.0_aarch64.dmg)
- **Windows (x64 `.exe`):** [AWS Manager_3.1.0_x64-setup.exe](https://github.com/sebseb7/awsManager/releases/download/v3.1.0/AWS.Manager_3.1.0_x64-setup.exe)

A terminal-based and native desktop UI tool for managing AWS Account Notifications (AWS Health, Billing & Lifecycle Events), Route53, Domain Tester & Registrar (availability, TLD pricing & domain registration), EC2 Instances & Elastic IPs (with Reboot Lock protection), EC2 Security Groups, S3 Buckets (with scoped IAM key management), Amazon SES Identities (domains & email addresses), Zero-Lambda API Gateway -> AWS IoT Core WebSocket Webhooks (with Pos420 QR provisioning), AWS Cost & Invoices (Cost Explorer details, forecast & invoice PDFs), and AWS credential profiles across multiple accounts.

## Screenshots

### Desktop App (Tauri v2)

| Route53 DNS Records | EC2 Instances & Elastic IPs (Reboot Lock) |
| :---: | :---: |
| ![Desktop Route53](docs/desktop-route53.png) | ![Desktop EC2 Instances & Elastic IPs](docs/desktop-ec2-instances.png) |

| EC2 Security Groups | S3 Bucket IAM Keys (Single Write + Multiple Read) |
| :---: | :---: |
| ![Desktop EC2](docs/desktop-ec2.png) | ![Desktop S3 IAM Keys](docs/desktop-s3-keys.png) |

| Recreated IAM Key & QR Code | Amazon SES Identities (Domains & Email Addresses) |
| :---: | :---: |
| ![Desktop S3 QR Credentials](docs/desktop-s3-qr.png) | ![Desktop Amazon SES](docs/desktop-ses.png) |

| Amazon SES Email Receiving (S3 Rules) | IoT Webhooks (Zero-Lambda APIGW -> IoT WSS) |
| :---: | :---: |
| ![Desktop Amazon SES Email Receiving](docs/desktop-ses-receiving.png) | ![Desktop IoT Webhooks](docs/desktop-iot-webhooks.png) |

| AWS Cost & Invoices (Cost Details & Invoice PDFs) | Domain Tester & Registrar (Availability, Pricing & Buy) |
| :---: | :---: |
| ![Desktop Cost & Invoices](docs/desktop-cost.png) | ![Desktop Domain Tester](docs/desktop-domain-tester.png) |

| AWS Account Notifications (Health, Billing & Events) | AWS Accounts & Minimum IAM Permissions Guide |
| :---: | :---: |
| ![Desktop Notifications](docs/desktop-notifications.png) | ![Desktop Accounts](docs/desktop-accounts.png) |

### Terminal UI (TUI)

| Route53 DNS Records | EC2 Instances & Elastic IPs (Reboot Lock) |
| :---: | :---: |
| ![TUI Route53](docs/tui-route53.png) | ![TUI EC2 Instances & Elastic IPs](docs/tui-ec2-instances.png) |

| S3 Bucket IAM Keys | Recreated IAM Key & Terminal QR Code |
| :---: | :---: |
| ![TUI S3 IAM Keys](docs/tui-s3-keys.png) | ![TUI S3 QR Credentials](docs/tui-s3-qr.png) |

| Amazon SES Identities | Amazon SES Email Receiving (S3 Rules) |
| :---: | :---: |
| ![TUI Amazon SES](docs/tui-ses.png) | ![TUI Amazon SES Email Receiving](docs/tui-ses-receiving.png) |

| IoT Webhooks (Zero-Lambda APIGW -> IoT WSS) | AWS Cost & Invoices (Spend, Forecast & Invoices) |
| :---: | :---: |
| ![TUI IoT Webhooks](docs/tui-iot-webhooks.png) | ![TUI Cost & Invoices](docs/tui-cost.png) |

| Domain Tester & Registrar (Availability, Pricing & Buy) | AWS Account Notifications (Health, Billing & Events) |
| :---: | :---: |
| ![TUI Domain Tester](docs/tui-domain-tester.png) | ![TUI Notifications](docs/tui-notifications.png) |

> Screenshots are generated automatically with dummy data by running `npm test` (Playwright + Ink).

## Usage

### Desktop App (Tauri v2)

Download the pre-built macOS (`.dmg`) or Windows (`.exe`) installer from [GitHub Releases](https://github.com/sebseb7/awsManager/releases), or run locally from source:

```bash
cd desktop && npm install && npm run tauri dev
```

#### Verify Build Provenance

Every release binary built from `v2.5.2` onward includes a Sigstore-backed [GitHub Artifact Attestation](https://github.com/sebseb7/awsManager/attestations) cryptographically binding its SHA-256 digest to the exact commit SHA and `.github/workflows/release.yml` workflow run. To prove a downloaded installer was not modified or replaced after being built by GitHub Actions, verify it with the [GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify <downloaded-file> \
  --repo sebseb7/awsManager \
  --signer-workflow sebseb7/awsManager/.github/workflows/release.yml
```

Add `--source-ref refs/tags/v3.1.0` to also pin verification to a specific release tag.

### Terminal UI (CLI)

```bash
npm i . && npm run build && npm run start
```

## Features

- **AWS Account Notifications (AWS User Notifications / Console Bell)** — View the same account notifications shown in the AWS Console right after sign-in (works on the free **Basic Support** plan):
  - **Live Topbar Bell & Sidebar Badge**: Quietly loads active notifications on login/account switch and highlights alert/unhealthy counts in the topbar and sidebar
  - **Managed & Custom Hub Events**: Aggregates AWS Managed Notifications (`ListManagedNotificationEvents`: AWS Health planned lifecycle notices, operational alerts, Billing statements, Security notices) and custom Notification Hub events (`ListNotificationEvents`), filterable by source, severity (`Alerts & Unhealthy only`), and keyword
  - **Full Message Viewer**: Opens complete localized notification messages (`GetManagedNotificationEvent` / `GetNotificationEvent`), structured dimensions (affected account, service, region, event category), copyable ARN, and direct AWS Health Console reference links
- **Route53 DNS Records** — Manage A/AAAA/CNAME/MX/TXT/NS/CAA/HTTPS records across hosted zones
- **Domain Tester & Registrar (Route 53 Domains)** — Test domain availability, compare AWS TLD pricing, and register domains directly:
  - **Availability & Multi-TLD Lookup**: Check any full domain (e.g. `mybrand.dev`) or bare keyword (automatically checking `.com`, `.io`, `.ai`, `.dev`, `.app`, `.net`, `.org`, `.co`, `.de` in parallel + Route 53 domain suggestions), showing standard and `REGISTRY_PREMIUM` pricing
  - **TLD Price Explorer**: Search and sort AWS Route 53 registration, renewal, transfer, and restoration prices across supported TLDs
  - **Buy / Register Domains & Operations Tracker**: Register available domains for 1–10 years with auto-renew, WHOIS privacy protection, one-click registrant contact prefill from any existing registered domain in your account, AWS phone format auto-normalization (`+<cc>.<digits>`), `Consent.MaxPrice` price protection, explicit charge confirmation, and a live **My Domains & Ops** tracker
- **AWS Cost & Invoices (Cost Explorer + AWS Invoicing)** — Monitor AWS spending, drill into usage costs, and download official AWS Invoice PDFs:
  - **KPIs & Spend Trend**: View Month-to-Date (MTD) spend, AWS month-end forecast (with 80% prediction interval), previous-month comparison (% MoM), and latest invoice total across `MTD`, `Last Month`, `3m`, `6m`, and `12m` windows
  - **Cost Details & Service Usage Drilldown**: Break down unblended costs by AWS Service, Region, or Usage Type with share bars, and drill into any service's exact `UsageType` & usage quantities
  - **Invoices & PDF Downloads**: List AWS account invoices (showing both payment currency and base currency + subtotal/discount/tax/FX rate details), inspect any invoice's exact billing month in Cost Explorer, and download official AWS Invoice PDFs directly via `invoicing:GetInvoicePDF`
- **EC2 Instances & Elastic IPs** — View and manage EC2 instances and Elastic IPv4 addresses in one place:
  - **EC2 Instances**: Inspect instance state (`running`, `stopped`, etc.), instance type & architecture (`x86_64` / `arm64`), availability zone, public IPv4 (with an `EIP` badge when backed by an Elastic IP), private IPv4, IPv6, VPC/subnet, SSH key pair, attached security groups, and launch timestamp
  - **Reboot, Start/Stop & Reboot Lock**: Reboot, start, or stop instances with persistent **Reboot Lock** protection (stored as the `RebootLock=true` EC2 tag so locked production instances cannot be accidentally rebooted or stopped across Desktop or TUI)
  - **Elastic IPs (EIPs) & Reverse DNS (PTR)**: List all allocated VPC Elastic IPs with Name tag, Allocation ID, status (`ASSOCIATED` vs `UNASSOCIATED`/idle), attached EC2 instance name & ID (or ENI), private IP, association ID, Reverse DNS (`PTR`) record, and network border group/pool; allocate new Elastic IPs, associate/reassociate them with instances, update or clear Reverse DNS (`PTR`) records, disassociate, or release idle addresses (automatically clearing Reverse DNS first so AWS does not block `ReleaseAddress`)
- **EC2 Security Groups** — View, add, and delete inbound rules for security groups
- **S3 Buckets** — List, create (with optional scoped Put-Only and/or Read-Only IAM user creation — never delete — optional browser read-only CORS setup, plus a scannable QR code of bucket & credentials), and delete S3 buckets; toggle browser read-only **CORS** (`GET`, `AllowedOrigins: ["*"]`, `ExposeHeaders: ["x-amz-bucket-region"]`) per bucket from the bucket list or object browser; manage per-bucket IAM keys (revoke/recreate read & write keys, multiple read keys allowed, max 1 write key per bucket); and browse prefixes/folders to upload, download, or delete objects
- **Amazon SES Identities & SMTP** — List, filter, add, and delete domain and email address identities with verification, DKIM, DMARC, inbound MX, and sending status:
  - Auto-detects matching Route53 hosted zones across all configured AWS accounts and publishes Easy DKIM `CNAME` and DMARC `TXT` (`_dmarc.<domain>`) records automatically or on demand
  - Offers optional region-aware SES inbound `MX` (`10 inbound-smtp.<region>.amazonaws.com`) publishing for domains (with overwrite warning if an existing MX record is present)
  - Highlights unverified email identities with an **Action required** inbox verification banner and one-click **Resend** verification email action
  - Manages multiple per-email **SMTP Sender Keys** (`AmazonSesSendingAccess` IAM users under `/ses-smtp-users/`, scoped to `ses:FromAddress`) with SigV4-derived SMTP passwords, rotation, revocation, and an integrated **SMTP Send Tester** (`lettre` in Desktop, `nodemailer` in TUI)
  - **Email Receiving (Receipt Rule Sets, S3 Delivery & External Forwarding)**: Manage SES v1 receipt rule sets (create, activate, switch, delete inactive sets) and ordered S3 delivery receipt rules (rule status enable/disable, TLS policy `Optional`/`Required`, spam & virus scanning, recipient domain/address conditions, S3 bucket & object key prefix, optional KMS encryption with default `alias/aws/ses` ARN resolution, optional IAM Role & SNS topic, rule reordering, one-click `AllowSESPuts` S3 bucket policy provisioning, and one-click **External Email Forwarding** via auto-managed AWS Lambda `awsmanager-ses-fwd-*` + scoped IAM role `/ses-forwarder-roles/` that rewrites `From:`, preserves `Reply-To:` and attachments, relays via `ses:SendRawEmail`, and optionally auto-deletes the raw email from S3 right after forwarding succeeds)
- **IoT Webhooks (Zero-Lambda API Gateway -> AWS IoT Core WebSockets & Pos420 QR)** — Provision and manage enterprise, zero-cold-start webhook channels for POS payment terminals behind CGNAT:
  - **Zero-Lambda Edge Validation & Sanitization**: Auto-provisions a regional REST API (`pos420-webhooks`, stage `v1` with configurable RPS/burst throttling) backed by an isolated IAM execution role (`/iot-webhook-roles/`), Draft-04 JSON Schema body validation (`solo.transaction.updated`), `passthroughBehavior: NEVER` VTL payload sanitization, and per-shop 192-bit `wh_...` capability URLs with one-click URL rotation
  - **Multi-Terminal WebSocket Isolation (`wss://:443`) & Pos420 QR Codes**: Manages scoped subscribe-only IAM keys under `/iot-webhook-users/` (`iot:Connect` on `pos-<channel>-*`, `iot:Subscribe`/`iot:Receive` on `pos420/webhooks/<channel>`, zero `iot:Publish`) and renders compact `pos420settings` v1 QR codes + an integrated live HTTPS webhook push tester and legacy wildcard-policy security auditor
- **AWS Account Management & 6-Digit PIN-Encrypted Auth Vault** — Add, edit, and remove AWS credential profiles directly from the tool, with an interactive **Minimum IAM Permissions** policy generator:
  - **PIN-Only Encrypted Storage**: Auth data is stored exclusively encrypted in `~/.awsmanager/auth.enc.json` (never in plaintext on disk; existing `~/.aws-domain-manager/auth.enc.json` vaults are migrated automatically)
  - **Salted PIN Hash Verification**: When the first account is created, the app prompts for a **6-digit PIN**, generates a random 16-byte cryptographic salt, stores a salted PBKDF2-HMAC-SHA256 verification hash (`pinHash`) to immediately verify whether an entered PIN is correct, and asks for that 6-digit PIN on every launch of the app
- Terminal UI with keyboard navigation and native Desktop App (Tauri v2)

## Navigation

```
Resource Selection
  ├── AWS Account Notifications
  │     ├── Select account
  │     └── View Health/Billing/User notifications (Enter read full message, f filter All/Managed/Alerts, r refresh)
  │
  ├── Route53 Hosted Zones
  │     ├── Select account
  │     ├── Select hosted zone
  │     └── View/manage DNS records (a/A/c/C/h/m/t/n to add, d to delete)
  │
  ├── Domain Tester & Registrar
  │     ├── Select account
  │     └── Check availability & pricing (s search, o only-available, b buy domain, Tab switch Check/Pricing/My Domains)
  │
  ├── AWS Cost & Invoices
  │     ├── Select account
  │     └── Cost details & invoices (Tab switch Details/Invoices, p period, g group-by, Enter usage drilldown/month costs, d download invoice PDF)
  │
  ├── EC2 Instances & Elastic IPs
  │     ├── Select account
  │     ├── View/manage EC2 instances (l lock/unlock reboot, r reboot, s start/stop, v/Enter details)
  │     └── View/manage Elastic IPs (n allocate, a associate, p reverse DNS, u disassociate, d release)
  │
  ├── EC2 Security Groups
  │     ├── Select account
  │     ├── Select security group
  │     └── View/manage inbound rules (a to add, d to delete)
  │
  ├── S3 Buckets
  │     ├── Select account
  │     ├── View/create/delete buckets (a to create, c to toggle CORS, k for IAM keys, d to delete, Enter to browse)
  │     ├── Manage per-bucket IAM keys (w write key, n/a read key, r recreate, d revoke)
  │     └── Browse/manage bucket objects (Enter to open folder, c to toggle CORS, u to upload, g to download, k for IAM keys, d to delete)
  │
  ├── Amazon SES Identities
  │     ├── Select account
  │     ├── View/add/delete domains & emails (a add, v/Enter DNS, p publish DKIM/DMARC, m publish MX, r resend verification, k SMTP keys, e email receiving, d delete)
  │     ├── Manage per-email SMTP Sender Keys (a/n add key, t SMTP send tester, r recreate, d revoke)
  │     └── Manage Email Receiving S3 Rules (a add rule, e/Enter edit, t toggle, [/] reorder, b S3 policy, s switch set, c new set, x activate set, d delete)
  │
  └── Manage AWS Accounts
        └── View/add/edit/remove AWS profiles (a to add, e/Enter to edit, d to remove)
```

### Key Bindings

| Key | Route53 Records | EC2 Instances & EIPs | EC2 Rules | S3 Buckets / Objects | Amazon SES Identities | SES Email Receiving | SES SMTP Keys | Manage AWS Accounts |
|-----|----------------|----------------------|-----------|----------------------|-----------------------|---------------------|---------------|---------------------|
| `↑/↓` | Navigate list | Navigate instances & EIPs | Navigate list | Navigate list | Navigate list | Navigate rules | Navigate list | Navigate list |
| `Tab` | — | Jump Instances ↔ EIPs | — | — | — | — | — | — |
| `Enter` | Select | View instance details | Select | Browse bucket / folder | View DNS records | Edit selected rule | — | Edit selected account |
| `a` | Add A record | Associate EIP with instance | Add inbound rule | Create bucket | Add domain or email | Add S3 receipt rule | Add sender key | Add AWS account |
| `A` | Add AAAA record | — | — | — | — | — | — | — |
| `b` | — | — | — | — | — | Apply `AllowSESPuts` S3 policy | — | — |
| `c` | Add CNAME record | — | — | Toggle bucket CORS | — | Create rule set | — | — |
| `C` | Add CAA record | — | — | — | — | — | — | — |
| `e` | — | — | — | — | Open Email Receiving | Edit selected rule | — | Edit selected account |
| `g` | — | — | — | Download file (objects) | — | — | — | — |
| `h` | Add HTTPS record | — | — | — | — | — | — | — |
| `k` | — | — | — | Manage bucket IAM keys | Manage email SMTP keys | — | — | — |
| `l` | — | Toggle Reboot Lock | — | — | — | — | — | — |
| `m` | Add MX record | — | — | — | Publish inbound MX (domains) | — | — | — |
| `n` | Add NS record | Allocate new Elastic IP | — | Add read key (S3 keys) | — | — | Add sender key | — |
| `p` | — | Update/clear Reverse DNS (PTR) | — | — | Publish DKIM/DMARC to R53 | — | — | — |
| `r` | — | Reboot instance (if unlocked) | — | Recreate key (S3 keys) | Resend verification email | — | Recreate SMTP key | — |
| `s` | — | Start / stop instance | — | — | — | Switch rule set | — | — |
| `t` | Add TXT record | — | — | — | — | Toggle rule enabled/disabled | Open SMTP send tester | — |
| `u` | — | Disassociate Elastic IP | — | Upload file (objects) | — | — | — | — |
| `v` | — | View instance details | — | — | View DNS records | — | — | — |
| `x` | — | — | — | — | — | Activate selected rule set | — | — |
| `[/]` | — | — | — | — | — | Move rule up / down | — | — |
| `d` | Delete selected | Release idle Elastic IP | Delete selected rule | Delete / revoke | Delete identity | Delete selected rule | Revoke sender key | Remove selected account |
| `Esc` | Go back | Go back | Go back | Up folder / back | Go back | Back to SES identities | Back to SES identities | Go back |

## Requirements

- Node.js 18+
- AWS credentials added via **Manage AWS Accounts** (encrypted with a 6-digit PIN and salted PIN hash in `~/.awsmanager/auth.enc.json`)

## Minimum IAM Permissions (Least Privilege)

Create a dedicated IAM user for this tool instead of using root or `AdministratorAccess` credentials. The optimized policy below fits under AWS's **2,048-character** inline user policy limit (~1,952 non-whitespace characters) — omit any actions or statements for services you do not use (or customize interactively in the Desktop App's **AWS Accounts** view):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "GlobalAndListActions",
      "Effect": "Allow",
      "Action": [
        "route53:ListHostedZones",
        "route53domains:CheckDomain*",
        "route53domains:GetDomain*",
        "route53domains:List*",
        "route53domains:RegisterDomain",
        "ce:GetCost*",
        "invoicing:ListInvoiceSummaries",
        "invoicing:GetInvoicePDF",
        "notifications:List*",
        "notifications:Get*",
        "ec2:DescribeInstances",
        "ec2:DescribeAddresses",
        "ec2:RebootInstances",
        "ec2:StartInstances",
        "ec2:StopInstances",
        "ec2:*Tags",
        "ec2:*Address",
        "ec2:*Address*Attribute",
        "ec2:DescribeSecurityGroup*",
        "ec2:*SecurityGroupIngress",
        "s3:ListAllMyBuckets",
        "iam:ListUsers",
        "ses:ListEmailIdentities",
        "ses:CreateEmailIdentity",
        "ses:*EmailIdentity",
        "ses:*ReceiptRule*",
        "iot:DescribeEndpoint",
        "iot:*Policy*"
      ],
      "Resource": "*"
    },
    {
      "Sid": "ApiGatewayV1RestApisOnly",
      "Effect": "Allow",
      "Action": [
        "apigateway:GET",
        "apigateway:POST",
        "apigateway:PUT",
        "apigateway:PATCH",
        "apigateway:DELETE"
      ],
      "Resource": [
        "arn:aws:apigateway:*::/restapis",
        "arn:aws:apigateway:*::/restapis/*",
        "arn:aws:apigateway:*::/tags/*"
      ]
    },
    {
      "Sid": "Route53Records",
      "Effect": "Allow",
      "Action": [
        "route53:ListResourceRecordSets",
        "route53:ChangeResourceRecordSets"
      ],
      "Resource": "arn:aws:route53:::hostedzone/*"
    },
    {
      "Sid": "S3BucketsAndObjects",
      "Effect": "Allow",
      "Action": [
        "s3:CreateBucket",
        "s3:DeleteBucket",
        "s3:GetBucketLocation",
        "s3:ListBucket",
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:*BucketPolicy",
        "s3:*BucketCORS"
      ],
      "Resource": [
        "arn:aws:s3:::*",
        "arn:aws:s3:::*/*"
      ]
    },
    {
      "Sid": "SesForwarderLambda",
      "Effect": "Allow",
      "Action": [
        "lambda:*Function*",
        "lambda:*Permission"
      ],
      "Resource": "arn:aws:lambda:*:*:function:awsmanager-ses-fwd-*"
    },
    {
      "Sid": "IAMScopedUsersOnly",
      "Effect": "Allow",
      "Action": [
        "iam:*User*",
        "iam:*AccessKey*",
        "iam:*Role*",
        "iam:PassRole"
      ],
      "Resource": [
        "arn:aws:iam::*:user/s3-bucket-users/*",
        "arn:aws:iam::*:user/ses-smtp-users/*",
        "arn:aws:iam::*:user/iot-webhook-users/*",
        "arn:aws:iam::*:role/iot-webhook-roles/*",
        "arn:aws:iam::*:role/ses-forwarder-roles/*"
      ]
    }
  ]
}
```

### Locking down permissions further

- **IAM user & role isolation**: Optional per-bucket S3 users are placed under `/s3-bucket-users/`, per-email SES SMTP sender users under `/ses-smtp-users/`, POS WebSocket users under `/iot-webhook-users/`, API Gateway execution roles under `/iot-webhook-roles/`, and SES Lambda forwarder roles under `/ses-forwarder-roles/` (with functions scoped to `awsmanager-ses-fwd-*`). The `IAMScopedUsersOnly` statement ensures this tool's management user cannot modify or pass any other IAM users or roles in your account.
- **Scoped Route53 / S3 / API Gateway resources**: Replace `arn:aws:route53:::hostedzone/*` with specific hosted zone IDs, `arn:aws:s3:::*` with specific bucket name patterns (e.g. `arn:aws:s3:::my-prefix-*`), or pin `arn:aws:apigateway:*::/restapis*` to your region (and specific REST API ID once `pos420-webhooks` is created). API Gateway V2 (`/apis`) is excluded entirely.
- **Read-only usage**: Remove write actions (`ChangeResourceRecordSets`, `RebootInstances`, `StartInstances`, `StopInstances`, `CreateTags`, `DeleteTags`, `AllocateAddress`, `AssociateAddress`, `DisassociateAddress`, `ReleaseAddress`, `AuthorizeSecurityGroupIngress`, `RevokeSecurityGroupIngress`, `CreateBucket`, `DeleteBucket`, `PutObject`, `DeleteObject`, `CreateEmailIdentity`, `DeleteEmailIdentity`, `apigateway:POST`/`PUT`/`PATCH`/`DELETE`, `iam:ListUsers`) and the `IAMScopedUsersOnly` statement if you only need read/view access.
