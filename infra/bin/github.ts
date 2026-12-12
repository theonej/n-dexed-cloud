#!/usr/bin/env node
// One-time setup for deploying from GitHub Actions: the IAM role the deploy
// workflow assumes (lib/github-stack.ts). A separate app from bin/app.ts, so
// the workflow's own deploys never touch the role they run as. Deploy it once,
// with your own credentials, after `cdk bootstrap`:
//
//   npm run github-role -- -c githubRepo=OWNER/NAME
//
// Context options (-c name=value):
//   githubRepo             required: the repository, as owner/name
//   githubEnvironment      GitHub environment of the deploy job, default production
//   githubOidcProviderArn  GitHub's OIDC provider, if the account already has one
//   cdkQualifier           qualifier given to `cdk bootstrap`, default hnb659fds
//   stackPrefix            default NdexedCloud

import { App, Tags } from 'aws-cdk-lib';
import { GitHubDeployStack } from '../lib/github-stack.js';

const app = new App();
const ctx = (key: string): string | undefined => app.node.tryGetContext(key) ?? undefined;

const repository = ctx('githubRepo');
if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
  throw new Error('context githubRepo is required, as owner/name: deploy with -c githubRepo=OWNER/NAME');
}
const environment = ctx('githubEnvironment') ?? 'production';
const cdkQualifier = ctx('cdkQualifier') ?? 'hnb659fds';
const prefix = ctx('stackPrefix') ?? 'NdexedCloud';

new GitHubDeployStack(app, `${prefix}GitHubDeploy`, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  description: `n-dexed cloud: IAM role for deploys from GitHub Actions (${repository})`,
  repository,
  environment,
  oidcProviderArn: ctx('githubOidcProviderArn'),
  cdkQualifier,
});

Tags.of(app).add('project', 'n-dexed-cloud');
