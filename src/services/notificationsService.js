import {
  NotificationsClient,
  ListManagedNotificationEventsCommand,
  GetManagedNotificationEventCommand,
  ListNotificationEventsCommand,
  GetNotificationEventCommand,
  ListNotificationHubsCommand,
} from '@aws-sdk/client-notifications';
import { fromIni } from '@aws-sdk/credential-provider-ini';

const buildAccountCredentials = (account) => {
  if (account?.accessKeyId && account?.secretAccessKey) {
    return {
      accessKeyId: account.accessKeyId,
      secretAccessKey: account.secretAccessKey,
      ...(account.sessionToken ? { sessionToken: account.sessionToken } : {}),
    };
  }
  return fromIni({ profile: account?.profile });
};

const createNotificationsClient = (account, region = 'us-east-1') =>
  new NotificationsClient({
    region: region || 'us-east-1',
    credentials: buildAccountCredentials(account),
  });

export const expandTextTemplate = (raw = '', parts = {}) => {
  const str = String(raw || '');
  if (!str || !str.includes('{{')) return str;
  return str.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, key) => {
    const trimmed = String(key || '').trim();
    return Object.prototype.hasOwnProperty.call(parts, trimmed) ? parts[trimmed] : match;
  });
};

const flattenTextParts = (textParts = {}) => {
  const flat = {};
  for (const [key, val] of Object.entries(textParts || {})) {
    const byLocale = val?.textByLocale || {};
    const resolved =
      byLocale.en_US ||
      Object.values(byLocale)[0] ||
      val?.displayText ||
      val?.url ||
      '';
    if (resolved) flat[key] = resolved;
  }
  return flat;
};

export const isAttentionNotification = (eventStatus = '', notificationType = '') => {
  const st = String(eventStatus || '').toUpperCase();
  const nt = String(notificationType || '').toUpperCase();
  return st === 'UNHEALTHY' || nt === 'ALERT' || nt === 'WARNING';
};

export const loadNotifications = async (account, maxItems = 50) => {
  const limit = Math.max(1, Math.min(100, Number(maxItems) || 50));
  const globalClient = createNotificationsClient(account, 'us-east-1');

  const notifications = [];
  const seenArns = new Set();
  let managedCount = 0;
  let userCount = 0;
  let managedWarning = null;
  let userWarning = null;

  // 1. AWS Managed Account Notifications (AWS Health, Billing, Account, Security)
  let nextToken;
  for (let page = 0; page < 3; page += 1) {
    try {
      const resp = await globalClient.send(
        new ListManagedNotificationEventsCommand({
          locale: 'en_US',
          maxResults: limit,
          ...(nextToken ? { nextToken } : {}),
        })
      );
      for (const ev of resp.managedNotificationEvents || []) {
        const arn = ev.arn || '';
        if (!arn || seenArns.has(arn)) continue;
        seenArns.add(arn);
        const summary = ev.notificationEvent;
        const meta = summary?.sourceEventMetadata;
        managedCount += 1;
        notifications.push({
          arn,
          configurationArn: ev.managedNotificationConfigurationArn || '',
          category: 'managed',
          hubRegion: 'us-east-1',
          relatedAccount: ev.relatedAccount || '',
          creationTime: ev.creationTime ? new Date(ev.creationTime).toISOString() : '-',
          headline: summary?.messageComponents?.headline || 'AWS Account Notification',
          source: meta?.source || 'aws.notifications',
          eventType: meta?.eventType || '',
          eventOriginRegion: meta?.eventOriginRegion || 'global',
          eventStatus: summary?.eventStatus || 'HEALTHY',
          notificationType: summary?.notificationType || 'INFORMATIONAL',
          aggregationEventType: ev.aggregationEventType || 'NONE',
          eventCount: ev.aggregationSummary?.eventCount || 1,
        });
      }
      if (notifications.length >= limit || !resp.nextToken) break;
      nextToken = resp.nextToken;
    } catch (err) {
      managedWarning = `Failed to load AWS managed notifications: ${err.message}`;
      break;
    }
  }

  // 2. Discover Notification Hubs and fetch custom user notification events
  let hubRegions = [];
  try {
    const hubResp = await globalClient.send(new ListNotificationHubsCommand({ maxResults: 10 }));
    hubRegions = (hubResp.notificationHubs || [])
      .sort(
        (a, b) =>
          (a.creationTime ? new Date(a.creationTime).getTime() : 0) -
          (b.creationTime ? new Date(b.creationTime).getTime() : 0)
      )
      .map((h) => h.notificationHubRegion)
      .filter(Boolean);
  } catch {
    // Non-fatal if ListNotificationHubs is unavailable
  }

  if (hubRegions.length > 0) {
    const primaryHub = hubRegions[0];
    const hubClient = createNotificationsClient(account, primaryHub);
    try {
      const resp = await hubClient.send(
        new ListNotificationEventsCommand({
          locale: 'en_US',
          maxResults: limit,
        })
      );
      for (const ev of resp.notificationEvents || []) {
        const arn = ev.arn || '';
        if (!arn || seenArns.has(arn)) continue;
        seenArns.add(arn);
        const summary = ev.notificationEvent;
        const meta = summary?.sourceEventMetadata;
        userCount += 1;
        notifications.push({
          arn,
          configurationArn: ev.notificationConfigurationArn || '',
          category: 'user',
          hubRegion: primaryHub,
          relatedAccount: ev.relatedAccount || '',
          creationTime: ev.creationTime ? new Date(ev.creationTime).toISOString() : '-',
          headline: summary?.messageComponents?.headline || 'Notification Event',
          source: meta?.source || 'aws.notifications',
          eventType: meta?.eventType || '',
          eventOriginRegion: meta?.eventOriginRegion || primaryHub,
          eventStatus: summary?.eventStatus || 'HEALTHY',
          notificationType: summary?.notificationType || 'INFORMATIONAL',
          aggregationEventType: ev.aggregationEventType || 'NONE',
          eventCount: ev.aggregationSummary?.eventCount || 1,
        });
      }
    } catch (err) {
      userWarning = `Custom user notifications (${primaryHub}) unavailable: ${err.message}`;
    }
  }

  if (notifications.length === 0 && managedWarning) {
    throw new Error(managedWarning);
  }

  notifications.sort((a, b) => b.creationTime.localeCompare(a.creationTime));

  const unhealthyCount = notifications.filter(
    (n) => String(n.eventStatus).toUpperCase() === 'UNHEALTHY'
  ).length;
  const alertCount = notifications.filter((n) =>
    isAttentionNotification(n.eventStatus, n.notificationType)
  ).length;

  return {
    hubRegions,
    managedCount,
    userCount,
    unhealthyCount,
    alertCount,
    managedWarning,
    userWarning,
    notifications,
  };
};

export const loadNotificationDetail = async (
  account,
  arn,
  category = 'managed',
  hubRegion = 'us-east-1'
) => {
  const cleanArn = String(arn || '').trim();
  if (!cleanArn) throw new Error('Notification ARN is required.');
  const region = String(hubRegion || 'us-east-1').trim() || 'us-east-1';
  const client = createNotificationsClient(account, region);

  if (String(category).toLowerCase() === 'user') {
    const resp = await client.send(
      new GetNotificationEventCommand({ arn: cleanArn, locale: 'en_US' })
    );
    const content = resp.content;
    const flatParts = flattenTextParts(content?.textParts);
    const mc = content?.messageComponents;
    const meta = content?.sourceEventMetadata;
    const headline = expandTextTemplate(mc?.headline || '', flatParts);
    const paragraphSummary = expandTextTemplate(mc?.paragraphSummary || '', flatParts);
    const completeDescription =
      expandTextTemplate(mc?.completeDescription || mc?.markupDescription || '', flatParts) ||
      paragraphSummary;
    const dimensions = (mc?.dimensions || []).map((d) => ({
      name: d.name || '',
      value: expandTextTemplate(d.value || '', flatParts),
    }));

    return {
      arn: resp.arn || cleanArn,
      configurationArn: resp.notificationConfigurationArn || '',
      category: 'user',
      creationTime: resp.creationTime ? new Date(resp.creationTime).toISOString() : '-',
      startTime: content?.startTime ? new Date(content.startTime).toISOString() : '',
      endTime: content?.endTime ? new Date(content.endTime).toISOString() : '',
      headline,
      paragraphSummary,
      completeDescription,
      source: meta?.source || '',
      eventType: meta?.eventType || '',
      eventOriginRegion: meta?.eventOriginRegion || region,
      eventStatus: content?.eventStatus || 'HEALTHY',
      notificationType: content?.notificationType || 'INFORMATIONAL',
      sourceEventDetailUrl: content?.sourceEventDetailUrl || '',
      sourceEventDetailUrlDisplayText: content?.sourceEventDetailUrlDisplayText || '',
      dimensions,
    };
  }

  const resp = await client.send(
    new GetManagedNotificationEventCommand({ arn: cleanArn, locale: 'en_US' })
  );
  const content = resp.content;
  const flatParts = flattenTextParts(content?.textParts);
  const mc = content?.messageComponents;
  const headline = expandTextTemplate(mc?.headline || '', flatParts);
  const paragraphSummary = expandTextTemplate(mc?.paragraphSummary || '', flatParts);
  const completeDescription =
    expandTextTemplate(mc?.completeDescription || mc?.markupDescription || '', flatParts) ||
    paragraphSummary;
  const dimensions = (mc?.dimensions || []).map((d) => ({
    name: d.name || '',
    value: expandTextTemplate(d.value || '', flatParts),
  }));
  const dimVal = (needle) =>
    dimensions.find((d) => d.name.toLowerCase() === needle.toLowerCase())?.value || '';

  return {
    arn: resp.arn || cleanArn,
    configurationArn: resp.managedNotificationConfigurationArn || '',
    category: 'managed',
    creationTime: resp.creationTime ? new Date(resp.creationTime).toISOString() : '-',
    startTime: content?.startTime ? new Date(content.startTime).toISOString() : '',
    endTime: content?.endTime ? new Date(content.endTime).toISOString() : '',
    headline,
    paragraphSummary,
    completeDescription,
    source: dimVal('Service'),
    eventType: dimVal('Event type code'),
    eventOriginRegion: dimVal('Event region') || 'global',
    eventStatus: content?.eventStatus || 'HEALTHY',
    notificationType: content?.notificationType || 'INFORMATIONAL',
    sourceEventDetailUrl: content?.sourceEventDetailUrl || '',
    sourceEventDetailUrlDisplayText: content?.sourceEventDetailUrlDisplayText || '',
    dimensions,
  };
};
