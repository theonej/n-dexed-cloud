// The API on Fargate behind an Application Load Balancer.
//
//   internet -> ALB (public subnets) -> Fargate tasks (private subnets)
//                                         |-> DynamoDB (gateway endpoint)
//                                         |-> KMS, Secrets Manager, SES
//                                         '-> users' machines, via NAT
//
// Outbound traffic to machines leaves through NAT gateways with fixed
// Elastic IPs, so machine owners can open their n-dexed port to those
// addresses only.

import { fileURLToPath } from 'node:url';
import { Annotations, CfnOutput, Duration, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import type * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecsPatterns from 'aws-cdk-lib/aws-ecs-patterns';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as kms from 'aws-cdk-lib/aws-kms';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53targets from 'aws-cdk-lib/aws-route53-targets';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';

export interface ServiceStackProps extends StackProps {
  readonly table: dynamodb.ITableV2;
  readonly credentialsKey: kms.IKey;
  readonly sessionSecret: secretsmanager.ISecret;
  /**
   * The API's DNS name, such as api.example.com, in a Route 53 hosted zone of
   * this account. The stack points it at the load balancer and, unless
   * certificateArn is given, creates its certificate, validated through DNS.
   */
  readonly domainName?: string;
  /** The hosted zone of domainName; default the domain without its first label. */
  readonly hostedZoneName?: string;
  /** ACM certificate for HTTPS. Without one (or a domainName) the API is served over plain HTTP, for testing only. */
  readonly certificateArn?: string;
  /**
   * The website's DNS name, such as example.com, in domainName's hosted zone.
   * The same service answers it: the stack adds a certificate for it and
   * www.<it> to the load balancer, points both at it, and redirects www to
   * the name itself. Links in emails then point to the website.
   */
  readonly siteDomainName?: string;
  /**
   * The address people use, such as https://example.com; default
   * https://<siteDomainName>, else https://<domainName>. Links in emails point to it.
   */
  readonly publicUrl?: string;
  /** Verification and password-reset emails, sent through SES. */
  readonly email: {
    /** Sender, as "Name <address>" or a bare address, on a domain verified in SES. */
    readonly from: string;
    /** Region of the SES identity; default the stack's region. */
    readonly region?: string;
    readonly configurationSet?: string;
  };
  /**
   * The daily report of page views and sign-ups, emailed from email.from to
   * these addresses once a day, after hourUtc (default 13). Without
   * addresses, no report is sent.
   */
  readonly report?: {
    readonly to: string[];
    readonly hourUtc?: number;
  };
  /**
   * The accounts that administer the service, by address: signed in with one
   * of them, verified, the /admin page lists every machine of every account.
   * Without any, that page and its endpoint refuse everyone.
   */
  readonly adminEmails?: string[];
  /**
   * The one address that messages from the contact form on /private-ai go
   * to. Without it, the service's default (sales@n-dexed.com).
   */
  readonly salesEmailTo?: string;
  /**
   * The addresses emailed the messages accounts send the administrators from
   * the Messages page. Without any, the administrators (adminEmails).
   */
  readonly messagesEmailTo?: string[];
  /**
   * The S3 bucket of n-dexed binaries that signed-in people download, as the
   * n-dexed repository's release workflow publishes them. The service can list
   * it and read its objects, and hands out presigned links to them. Without
   * it, downloads are off.
   */
  readonly binaries?: {
    readonly bucket: string;
    /** Region of the bucket; default the stack's region. */
    readonly region?: string;
  };
  /**
   * Prepaid credit, paid by card through Stripe or in Bitcoin through BTCPay
   * Server. secretName names a Secrets Manager secret, made outside the stack,
   * holding JSON with STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET, and for
   * Bitcoin BTCPAY_API_KEY and BTCPAY_WEBHOOK_SECRET; the task reads it when
   * it starts. Bitcoin also needs the server's address and the store's id.
   * Without a secret, payments are off.
   */
  readonly payments?: {
    readonly secretName?: string;
    readonly btcpayUrl?: string;
    readonly btcpayStoreId?: string;
  };
  /**
   * Monthly payouts of machine owners' earnings, through Stripe Connect,
   * with the Stripe key in the payments secret: on `day` of each month
   * (UTC, 1-28, default 1), of earnings at least `holdDays` old (default 30),
   * once they reach `minimumUsd` whole dollars (default 25). Off unless
   * enabled.
   */
  readonly payouts?: {
    readonly enabled: boolean;
    readonly day?: number;
    readonly minimumUsd?: number;
    readonly holdDays?: number;
  };
  /** NAT gateways, one per AZ used; 2 survives an AZ outage. */
  readonly natGateways: number;
  readonly minTasks: number;
  readonly maxTasks: number;
}

/**
 * Longest a connection may sit without sending a byte. A non-streaming
 * request sends nothing until generation finishes, so this bounds generation
 * time; streams send tokens continuously.
 */
const IDLE_TIMEOUT_SECONDS = 900;

/** The address in "Name <address>", or the whole string when it is a bare address. */
function senderAddress(from: string): string {
  const address = (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) {
    throw new Error(`emailFrom must be an address, or "Name <address>"; got ${JSON.stringify(from)}`);
  }
  return address;
}

/** The daily report's container settings; none without recipients. */
function reportEnvironment(report: ServiceStackProps['report']): Record<string, string> {
  const to = (report?.to ?? []).map((a) => a.trim()).filter(Boolean);
  if (!to.length) return {};
  for (const a of to) {
    if (!/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(a)) throw new Error(`reportEmailTo must be addresses separated by commas; got ${JSON.stringify(a)}`);
  }
  const hour = report?.hourUtc;
  if (hour !== undefined && !(Number.isInteger(hour) && hour >= 0 && hour <= 23)) {
    throw new Error(`reportHourUtc must be an hour from 0 to 23; got ${hour}`);
  }
  return { REPORT_EMAIL_TO: to.join(','), ...(hour !== undefined ? { REPORT_HOUR_UTC: String(hour) } : {}) };
}

/** The administrators' addresses for the container; none without any. */
function adminEnvironment(adminEmails: string[] | undefined): Record<string, string> {
  const list = (adminEmails ?? []).map((a) => a.trim()).filter(Boolean);
  for (const a of list) {
    if (!/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(a)) throw new Error(`adminEmails must be addresses separated by commas; got ${JSON.stringify(a)}`);
  }
  return list.length ? { ADMIN_EMAILS: list.join(',') } : {};
}

/** Where the contact form's messages go, for the container; the service's default without one. */
function salesEnvironment(salesEmailTo: string | undefined): Record<string, string> {
  const to = salesEmailTo?.trim();
  if (!to) return {};
  if (!/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(to)) throw new Error(`salesEmailTo must be one email address; got ${JSON.stringify(to)}`);
  return { SALES_EMAIL_TO: to };
}

/** Who is emailed accounts' messages to the administrators, for the container; the administrators without any. */
function messagesEnvironment(messagesEmailTo: string[] | undefined): Record<string, string> {
  const list = (messagesEmailTo ?? []).map((a) => a.trim()).filter(Boolean);
  for (const a of list) {
    if (!/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(a)) throw new Error(`messagesEmailTo must be addresses separated by commas; got ${JSON.stringify(a)}`);
  }
  return list.length ? { MESSAGES_EMAIL_TO: list.join(',') } : {};
}

/** The payout settings' container environment; checked here so a bad value fails the synth, not the tasks. */
function payoutsEnvironment(payouts: ServiceStackProps['payouts'], payments: ServiceStackProps['payments']): Record<string, string> {
  if (!payouts?.enabled) {
    if (payouts && (payouts.day !== undefined || payouts.minimumUsd !== undefined || payouts.holdDays !== undefined)) {
      throw new Error('payoutDay, payoutMinimumUsd and payoutHoldDays need payoutsEnabled=true');
    }
    return {};
  }
  if (!payments?.secretName) throw new Error('Payouts need paymentsSecretName: a secret holding STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET');
  const whole = (name: string, v: number | undefined, min: number, max: number) => {
    if (v !== undefined && !(Number.isInteger(v) && v >= min && v <= max)) throw new Error(`${name} must be a whole number from ${min} to ${max}; got ${v}`);
    return v === undefined ? undefined : String(v);
  };
  const day = whole('payoutDay', payouts.day, 1, 28);
  const minimum = whole('payoutMinimumUsd', payouts.minimumUsd, 1, 1_000_000);
  const hold = whole('payoutHoldDays', payouts.holdDays, 0, 365);
  return {
    PAYOUTS_ENABLED: 'true',
    ...(day ? { PAYOUT_DAY: day } : {}),
    ...(minimum ? { PAYOUT_MINIMUM_USD: minimum } : {}),
    ...(hold ? { PAYOUT_HOLD_DAYS: hold } : {}),
  };
}

/** The payment settings' container environment; checked here so a bad value fails the synth, not the tasks. */
function paymentsEnvironment(payments: ServiceStackProps['payments']): Record<string, string> {
  const { secretName, btcpayUrl, btcpayStoreId } = payments ?? {};
  if (!btcpayUrl && !btcpayStoreId) return {};
  if (!btcpayUrl || !btcpayStoreId) throw new Error('Bitcoin payments need both btcpayUrl and btcpayStoreId');
  if (!secretName) throw new Error('Bitcoin payments need paymentsSecretName: a secret holding BTCPAY_API_KEY and BTCPAY_WEBHOOK_SECRET');
  let url: URL;
  try {
    url = new URL(btcpayUrl);
  } catch {
    throw new Error(`btcpayUrl must be a URL, such as https://btcpay.example.com; got ${JSON.stringify(btcpayUrl)}`);
  }
  if (url.protocol !== 'https:') throw new Error(`btcpayUrl must use https; got ${JSON.stringify(btcpayUrl)}`);
  return { BTCPAY_URL: btcpayUrl, BTCPAY_STORE_ID: btcpayStoreId };
}

export class ServiceStack extends Stack {
  constructor(scope: Construct, id: string, props: ServiceStackProps) {
    super(scope, id, props);

    const eips = Array.from(
      { length: props.natGateways },
      (_, i) => new ec2.CfnEIP(this, `NatEip${i + 1}`, { domain: 'vpc', tags: [{ key: 'Name', value: `n-dexed-egress-${i + 1}` }] }),
    );
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: props.natGateways,
      natGatewayProvider: ec2.NatProvider.gateway({ eipAllocationIds: eips.map((e) => e.attrAllocationId) }),
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'app', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 22 },
      ],
      // Free, and keeps DynamoDB traffic off the NAT gateways.
      gatewayEndpoints: { DynamoDB: { service: ec2.GatewayVpcEndpointAwsService.DYNAMODB } },
    });

    const cluster = new ecs.Cluster(this, 'Cluster', { vpc, containerInsightsV2: ecs.ContainerInsights.ENABLED });
    const logGroup = new logs.LogGroup(this, 'ApiLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const domainName = props.domainName?.replace(/\.$/, '').toLowerCase();
    if (domainName !== undefined && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domainName)) {
      throw new Error(`domainName must be a DNS name, such as api.example.com; got ${JSON.stringify(props.domainName)}`);
    }
    const zone = domainName
      ? route53.HostedZone.fromLookup(this, 'Zone', { domainName: props.hostedZoneName ?? domainName.slice(domainName.indexOf('.') + 1) })
      : undefined;

    const certificate = props.certificateArn
      ? acm.Certificate.fromCertificateArn(this, 'Certificate', props.certificateArn)
      : domainName && zone
        ? new acm.Certificate(this, 'DomainCertificate', { domainName, validation: acm.CertificateValidation.fromDns(zone) })
        : undefined;
    const siteDomainName = props.siteDomainName?.replace(/\.$/, '').toLowerCase();
    if (siteDomainName !== undefined) {
      if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(siteDomainName)) {
        throw new Error(`siteDomainName must be a DNS name, such as example.com; got ${JSON.stringify(props.siteDomainName)}`);
      }
      if (!zone) throw new Error('siteDomainName needs domainName: the website is served from the API\'s hosted zone');
      const zoneName = zone.zoneName.replace(/\.$/, '');
      if (siteDomainName !== zoneName && !siteDomainName.endsWith(`.${zoneName}`)) {
        throw new Error(`siteDomainName ${siteDomainName} is not in the hosted zone ${zoneName}`);
      }
    }

    if (!certificate) {
      Annotations.of(this).addWarningV2(
        'ndexed:no-certificate',
        'No domainName or certificateArn given: the API is served over plain HTTP, so passwords and tokens cross the internet unencrypted. Use only for testing; deploy with -c domainName=api.example.com',
      );
    }

    const sender = senderAddress(props.email.from);
    const sesRegion = props.email.region ?? this.region;
    if (props.publicUrl !== undefined && !/^https?:\/\/[^/?#\s]+$/.test(props.publicUrl.replace(/\/$/, ''))) {
      throw new Error(`publicUrl must be a scheme and host, such as https://api.example.com; got ${JSON.stringify(props.publicUrl)}`);
    }
    const apiUrl = domainName ? `${certificate ? 'https' : 'http'}://${domainName}` : undefined;
    const siteUrl = siteDomainName ? `https://${siteDomainName}` : undefined;
    const publicUrl = props.publicUrl?.replace(/\/$/, '') ?? siteUrl ?? apiUrl;
    if (!publicUrl) {
      Annotations.of(this).addWarningV2(
        'ndexed:no-public-url',
        "No domainName or publicUrl given: links in verification and password-reset emails point at the load balancer's DNS name. Deploy with -c domainName=api.example.com",
      );
    }

    // Read by name; the stack never creates or changes it. The task's execution role may read it.
    const paymentsSecret = props.payments?.secretName
      ? secretsmanager.Secret.fromSecretNameV2(this, 'PaymentsSecret', props.payments.secretName)
      : undefined;

    const service = new ecsPatterns.ApplicationLoadBalancedFargateService(this, 'Api', {
      cluster,
      cpu: 512,
      memoryLimitMiB: 1024,
      desiredCount: props.minTasks,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
      platformVersion: ecs.FargatePlatformVersion.LATEST,
      taskSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      assignPublicIp: false,
      publicLoadBalancer: true,
      idleTimeout: Duration.seconds(IDLE_TIMEOUT_SECONDS),
      // An alias record for the domain, pointing at the load balancer.
      ...(domainName && zone ? { domainName, domainZone: zone } : {}),
      ...(certificate
        ? {
            certificate,
            protocol: elbv2.ApplicationProtocol.HTTPS,
            redirectHTTP: true,
            sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
          }
        : {}),
      circuitBreaker: { rollback: true },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      healthCheckGracePeriod: Duration.seconds(30),
      taskImageOptions: {
        image: ecs.ContainerImage.fromAsset(fileURLToPath(new URL('../../service', import.meta.url)), {
          platform: Platform.LINUX_ARM64,
        }),
        containerName: 'api',
        containerPort: 8080,
        environment: {
          TABLE_NAME: props.table.tableName,
          SECRETS_KMS_KEY_ID: props.credentialsKey.keyArn,
          // The ALB appends the client's address to X-Forwarded-For.
          TRUST_PROXY_HOPS: '1',
          // Node must keep idle connections open longer than the ALB does.
          KEEP_ALIVE_TIMEOUT_MS: String((IDLE_TIMEOUT_SECONDS + 5) * 1000),
          // A generation must finish before the ALB gives up on a silent connection.
          UPSTREAM_TIMEOUT_MS: String((IDLE_TIMEOUT_SECONDS - 30) * 1000),
          LOG_LEVEL: 'info',
          EMAIL_FROM: props.email.from,
          ...(props.email.region ? { SES_REGION: props.email.region } : {}),
          ...(props.email.configurationSet ? { SES_CONFIGURATION_SET: props.email.configurationSet } : {}),
          ...reportEnvironment(props.report),
          ...adminEnvironment(props.adminEmails),
          ...salesEnvironment(props.salesEmailTo),
          ...messagesEnvironment(props.messagesEmailTo),
          ...(props.binaries ? { BINARIES_BUCKET: props.binaries.bucket } : {}),
          ...(props.binaries?.region ? { BINARIES_REGION: props.binaries.region } : {}),
          ...paymentsEnvironment(props.payments),
          ...payoutsEnvironment(props.payouts, props.payments),
        },
        secrets: {
          JWT_SECRET: ecs.Secret.fromSecretsManager(props.sessionSecret),
          ...(paymentsSecret ? { PAYMENTS_SECRETS: ecs.Secret.fromSecretsManager(paymentsSecret) } : {}),
        },
        logDriver: ecs.LogDrivers.awsLogs({ streamPrefix: 'api', logGroup }),
      },
    });

    // On SIGTERM the app drains its requests. Fargate allows at most 120 s.
    const taskDef = service.taskDefinition.node.defaultChild as ecs.CfnTaskDefinition;
    taskDef.addPropertyOverride('ContainerDefinitions.0.StopTimeout', 120);

    service.targetGroup.configureHealthCheck({
      path: '/healthz',
      healthyHttpCodes: '200',
      interval: Duration.seconds(15),
      timeout: Duration.seconds(5),
      healthyThresholdCount: 2,
      unhealthyThresholdCount: 3,
    });
    // When a task is replaced, requests in flight (long streams included) get
    // this long to finish before the task is sent SIGTERM.
    service.targetGroup.setAttribute('deregistration_delay.timeout_seconds', '300');

    const scaling = service.service.autoScaleTaskCount({ minCapacity: props.minTasks, maxCapacity: props.maxTasks });
    scaling.scaleOnCpuUtilization('Cpu', {
      targetUtilizationPercent: 60,
      scaleOutCooldown: Duration.minutes(1),
      scaleInCooldown: Duration.minutes(5),
    });

    const taskRole = service.taskDefinition.taskRole;
    props.table.grantReadWriteData(taskRole);
    props.credentialsKey.grantEncryptDecrypt(taskRole);

    // Links in emails point here. Without a domain or publicUrl, at the load balancer.
    service.taskDefinition.defaultContainer!.addEnvironment(
      'PUBLIC_URL',
      publicUrl ?? `${certificate ? 'https' : 'http'}://${service.loadBalancer.loadBalancerDnsName}`,
    );
    // The API's own name, which the website's code sample shows.
    if (apiUrl && apiUrl !== publicUrl) service.taskDefinition.defaultContainer!.addEnvironment('API_URL', apiUrl);

    // The website: its own certificate beside the API's (the load balancer
    // picks one by the name asked for), its names pointed at the load
    // balancer, and www sent to the name itself, keeping path and query.
    if (siteDomainName && zone) {
      const www = `www.${siteDomainName}`;
      const siteCertificate = new acm.Certificate(this, 'SiteCertificate', {
        domainName: siteDomainName,
        subjectAlternativeNames: [www],
        validation: acm.CertificateValidation.fromDns(zone),
      });
      service.listener.addCertificates('SiteCertificates', [elbv2.ListenerCertificate.fromCertificateManager(siteCertificate)]);
      service.listener.addAction('WwwToSite', {
        priority: 10,
        conditions: [elbv2.ListenerCondition.hostHeaders([www])],
        action: elbv2.ListenerAction.redirect({ host: siteDomainName, permanent: true }),
      });
      const target = route53.RecordTarget.fromAlias(new route53targets.LoadBalancerTarget(service.loadBalancer));
      new route53.ARecord(this, 'SiteRecord', { zone, recordName: siteDomainName, target, comment: 'The website' });
      new route53.ARecord(this, 'WwwRecord', { zone, recordName: www, target, comment: 'Redirected to the website' });
      new CfnOutput(this, 'SiteUrl', { value: `https://${siteDomainName}`, description: 'The website' });
    }

    // Sending email, from the one sender address only. While the SES account
    // is in the sandbox, SES also checks the recipient's identity, hence every
    // identity rather than only the sender's domain.
    taskRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [
          this.formatArn({ service: 'ses', region: sesRegion, resource: 'identity', resourceName: '*' }),
          ...(props.email.configurationSet
            ? [this.formatArn({ service: 'ses', region: sesRegion, resource: 'configuration-set', resourceName: props.email.configurationSet })]
            : []),
        ],
        conditions: { StringEquals: { 'ses:FromAddress': sender } },
      }),
    );

    // Downloads: list the bucket of binaries and read its objects, nothing more.
    // The links the service hands out are signed with this role.
    if (props.binaries) {
      const bucketArn = `arn:${this.partition}:s3:::${props.binaries.bucket}`;
      taskRole.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ['s3:ListBucket'], resources: [bucketArn] }));
      taskRole.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ['s3:GetObject'], resources: [`${bucketArn}/*`] }));
    }

    new CfnOutput(this, 'ApiUrl', {
      value: apiUrl ?? publicUrl ?? `${certificate ? 'https' : 'http'}://${service.loadBalancer.loadBalancerDnsName}`,
      description: domainName ? 'The API' : 'The load balancer; point a DNS name (matching the certificate) at it',
    });
    new CfnOutput(this, 'EgressIps', {
      value: Fn.join(',', eips.map((e) => e.ref)),
      description: 'Requests to machines come from these addresses; owners can allow only these',
    });
  }
}
