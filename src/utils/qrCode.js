import QRCode from 'qrcode';

/**
 * Build a compact, universally parseable JSON payload for S3 bucket credentials QR codes.
 * @param {Object} params
 * @param {string} params.bucket
 * @param {string} params.region
 * @param {string} params.accessKeyId
 * @param {string} params.secretAccessKey
 * @param {string} [params.role]
 * @returns {string}
 */
export const buildBucketQrPayload = ({
  bucket,
  region,
  accessKeyId,
  secretAccessKey,
  role,
}) => {
  const payload = {
    bucket,
    region,
    ...(role ? { role } : {}),
    accessKeyId,
    secretAccessKey,
  };
  return JSON.stringify(payload);
};

/**
 * Build a compact JSON payload for SES SMTP sender credentials QR codes.
 * @param {Object} params
 * @param {string} params.host
 * @param {number} [params.port=587]
 * @param {string} params.user
 * @param {string} params.password
 * @param {string} params.sender
 * @param {string} [params.backupReceiver]
 * @param {string} [params.reconciliationReceiver]
 * @returns {string}
 */
export const buildSmtpQrPayload = ({
  host,
  port = 587,
  user,
  password,
  sender,
  backupReceiver,
  reconciliationReceiver,
}) => {
  const payload = {
    pos420settings: 1,
    smtphost: host,
    smtpport: String(Number(port) || 587),
    smtpuser: user,
    smtppassword: password,
    emailsender: sender,
    backupemailreceiver: backupReceiver || sender,
    reconciliationemailreceiver: reconciliationReceiver || sender,
  };
  return JSON.stringify(payload);
};

/**
 * Build a compact JSON payload for Pos420 SumUp IoT WebSocket + Webhook credentials QR codes.
 * @param {Object} params
 * @param {string} params.webhookUrl
 * @param {string} params.iotEndpoint
 * @param {string} params.region
 * @param {string} params.iotTopic
 * @param {string} params.clientPrefix
 * @param {string} params.accessKeyId
 * @param {string} params.secretAccessKey
 * @returns {string}
 */
export const buildIotWebhookQrPayload = ({
  webhookUrl,
  iotEndpoint,
  region,
  iotTopic,
  clientPrefix,
  accessKeyId,
  secretAccessKey,
}) => {
  const payload = {
    pos420settings: 1,
    sumupwebhook: webhookUrl,
    sumupiotendpoint: iotEndpoint,
    sumupiotregion: region,
    sumupiottopic: iotTopic,
    sumupiotclientprefix: clientPrefix,
    sumupiotaccesskey: accessKeyId,
    sumupiotsecretkey: secretAccessKey,
  };
  return JSON.stringify(payload);
};

/**
 * Render a QR code into compact Unicode half-block terminal lines.
 * Intended to be displayed with black foreground on white background so
 * cameras can scan it reliably on both dark and light terminal themes.
 * @param {string} text
 * @param {Object} [options]
 * @param {number} [options.margin=2]
 * @param {'L'|'M'|'Q'|'H'} [options.errorCorrectionLevel='L']
 * @returns {string[]}
 */
export const renderQrLines = (text, options = {}) => {
  const { margin = 2, errorCorrectionLevel = 'L' } = options;
  const qr = QRCode.create(text, { errorCorrectionLevel });
  const size = qr.modules.size;
  const totalSize = size + margin * 2;

  const isDark = (row, col) => {
    const r = row - margin;
    const c = col - margin;
    if (r < 0 || r >= size || c < 0 || c >= size) {
      return false;
    }
    return Boolean(qr.modules.get(r, c));
  };

  const lines = [];
  for (let row = 0; row < totalSize; row += 2) {
    let line = '';
    for (let col = 0; col < totalSize; col++) {
      const top = isDark(row, col);
      const bottom = row + 1 < totalSize ? isDark(row + 1, col) : false;

      if (top && bottom) {
        line += '█';
      } else if (top && !bottom) {
        line += '▀';
      } else if (!top && bottom) {
        line += '▄';
      } else {
        line += ' ';
      }
    }
    lines.push(line);
  }

  return lines;
};
