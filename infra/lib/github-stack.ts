// The IAM role that GitHub Actions deploys with (.github/workflows/deploy.yml).
//
// The workflow gets no stored AWS keys. Its deploy job asks GitHub for an
// OIDC token, and AWS exchanges the token for this role's credentials. That
// works only for a job in this repository that runs in the named GitHub
// environment, and that environment should accept only the main branch. The
// token must name the repository the way GitHub does for it: with immutable
// subjects, by the owner's and repository's IDs as well (subjectPrefix).
//
// The role can do one thing: assume the roles `cdk bootstrap` created for
// this account and region. Those publish the image and run CloudFormation.

import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';

const ISSUER = 'token.actions.githubusercontent.com';

export interface GitHubDeployStackProps extends StackProps {
  /** owner/name of the repository whose workflow deploys. */
  readonly repository: string;
  /**
   * How GitHub's OIDC tokens name the repository, in their `sub` claim: the
   * part before `:environment:`. Repositories with immutable subjects add the
   * owner's and the repository's IDs (`repo:owner@123/name@456`); others use
   * `repo:owner/name`, the default. GitHub's API gives it:
   * GET /repos/{owner}/{name}/actions/oidc/customization/sub, sub_claim_prefix.
   */
  readonly subjectPrefix?: string;
  /** GitHub environment the deploy job runs in. */
  readonly environment: string;
  /** GitHub's OIDC provider, when the account already has one (an account can have only one per issuer). */
  readonly oidcProviderArn?: string;
  /** Qualifier given to `cdk bootstrap`; its default is hnb659fds. */
  readonly cdkQualifier: string;
}

export class GitHubDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: GitHubDeployStackProps) {
    super(scope, id, props);

    const providerArn =
      props.oidcProviderArn ??
      new iam.OidcProviderNative(this, 'GitHubOidc', { url: `https://${ISSUER}`, clientIds: ['sts.amazonaws.com'] }).oidcProviderArn;

    const role = new iam.Role(this, 'DeployRole', {
      description: `Deploys n-dexed cloud from GitHub Actions: ${props.repository}, environment ${props.environment}`,
      assumedBy: new iam.WebIdentityPrincipal(providerArn, {
        StringEquals: {
          [`${ISSUER}:aud`]: 'sts.amazonaws.com',
          [`${ISSUER}:sub`]: `${props.subjectPrefix ?? `repo:${props.repository}`}:environment:${props.environment}`,
        },
      }),
      // A first deploy, or one that waits on ECS, can outlast an hour.
      maxSessionDuration: Duration.hours(2),
    });

    const bootstrapRoles = ['deploy', 'file-publishing', 'image-publishing', 'lookup'].map(
      (kind) => `arn:${this.partition}:iam::${this.account}:role/cdk-${props.cdkQualifier}-${kind}-role-${this.account}-${this.region}`,
    );
    role.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole', 'sts:TagSession'], resources: bootstrapRoles }));

    new CfnOutput(this, 'DeployRoleArn', {
      value: role.roleArn,
      description: 'Set as the AWS_DEPLOY_ROLE_ARN variable of the GitHub environment',
    });
  }
}
