// Stateful resources, in their own stack with termination protection, so the
// service stack can be changed or rebuilt freely without risk to data.

import { RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';

export class DataStack extends Stack {
  readonly table: dynamodb.TableV2;
  readonly credentialsKey: kms.Key;
  readonly sessionSecret: secretsmanager.Secret;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const S = dynamodb.AttributeType.STRING;

    // Single-table design; service/src/db/table.ts documents the layout and
    // defines the same table for local development. Keep the two in step.
    this.table = new dynamodb.TableV2(this, 'Table', {
      partitionKey: { name: 'PK', type: S },
      sortKey: { name: 'SK', type: S },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      // Request records and hourly rollups expire; daily rollups are kept.
      timeToLiveAttribute: 'expiresAt',
      globalSecondaryIndexes: [
        {
          // An account's machines and API keys.
          indexName: 'GSI1',
          partitionKey: { name: 'GSI1PK', type: S },
          sortKey: { name: 'GSI1SK', type: S },
          projectionType: dynamodb.ProjectionType.ALL,
        },
        {
          // Sparse: enabled machines, by when their next health check is due.
          indexName: 'GSI2',
          partitionKey: { name: 'GSI2PK', type: S },
          sortKey: { name: 'GSI2SK', type: S },
          projectionType: dynamodb.ProjectionType.KEYS_ONLY,
        },
      ],
    });

    this.credentialsKey = new kms.Key(this, 'MachineCredentialsKey', {
      description: 'Encrypts the credentials the n-dexed control plane uses to reach registered machines',
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    this.sessionSecret = new secretsmanager.Secret(this, 'SessionSigningSecret', {
      description: 'HMAC key that signs n-dexed control plane session tokens',
      generateSecretString: { passwordLength: 64, excludePunctuation: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });
  }
}
