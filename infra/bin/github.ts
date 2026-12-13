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
//   githubSubjectPrefix    how GitHub's OIDC tokens name the repository, such as
//                          repo:owner@123/name@456 for one with immutable subjects.
//                          Default: asked of GitHub with the gh CLI, if it is
//                          logged in, else repo:owner/name
//   githubEnvironment      GitHub environment of the deploy job, default production
//   githubOidcProviderArn  GitHub's OIDC provider, if the account already has one
//   cdkQualifier           qualifier given to `cdk bootstrap`, default hnb659fds
//   stackPrefix            default NdexedCloud

import { execFileSync } from 'node:child_process';
import { App, Tags } from 'aws-cdk-lib';
import { GitHubDeployStack } from '../lib/github-stack.js';

const app = new App();
const ctx = (key: string): string | undefined => app.node.tryGetContext(key) ?? undefined;

const repository = ctx('githubRepo');
if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
  throw new Error('context githubRepo is required, as owner/name: deploy with -c githubRepo=OWNER/NAME');
}
const environment = ctx('githubEnvironment') ?? 'production';

// GitHub's OIDC tokens name the repository in their sub claim. Repositories
// with immutable subjects use repo:owner@ownerId/name@repoId, which a renamed
// or re-created repository cannot imitate; the role must expect that form.
const subjectPrefix = ctx('githubSubjectPrefix') ?? askGitHubForSubjectPrefix(repository);
const parts = /^repo:([\w.-]+?)(?:@\d+)?\/([\w.-]+?)(?:@\d+)?$/.exec(subjectPrefix);
if (`${parts?.[1] ?? ''}/${parts?.[2] ?? ''}`.toLowerCase() !== repository.toLowerCase()) {
  throw new Error(`githubSubjectPrefix ${subjectPrefix} does not name ${repository}: give repo:OWNER/NAME, or repo:OWNER@ID/NAME@ID`);
}

/** The repository's sub claim prefix from GitHub, or repo:owner/name if gh cannot tell. */
function askGitHubForSubjectPrefix(repo: string): string {
  const fallback = `repo:${repo}`;
  try {
    const out = execFileSync('gh', ['api', `repos/${repo}/actions/oidc/customization/sub`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15_000,
    });
    const sub = JSON.parse(out) as { use_default?: boolean; sub_claim_prefix?: string };
    if (sub.use_default === false) {
      throw new Error(`${repo} customizes its OIDC subject claims: give its subject prefix with -c githubSubjectPrefix=...`);
    }
    return sub.sub_claim_prefix ?? fallback;
  } catch (err) {
    if (err instanceof Error && err.message.includes('customizes')) throw err;
    console.warn(`Could not ask GitHub how its OIDC tokens name ${repo} (is gh logged in?). Assuming ${fallback}; set -c githubSubjectPrefix=... if the repository uses immutable subjects.`);
    return fallback;
  }
}
const cdkQualifier = ctx('cdkQualifier') ?? 'hnb659fds';
const prefix = ctx('stackPrefix') ?? 'NdexedCloud';

new GitHubDeployStack(app, `${prefix}GitHubDeploy`, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  description: `n-dexed cloud: IAM role for deploys from GitHub Actions (${repository})`,
  repository,
  subjectPrefix,
  environment,
  oidcProviderArn: ctx('githubOidcProviderArn'),
  cdkQualifier,
});

Tags.of(app).add('project', 'n-dexed-cloud');
