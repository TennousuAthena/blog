import fs from 'node:fs';

const info = {
  buildTime: new Date().toISOString(),
  gitCommit: process.env.CF_PAGES_COMMIT_SHA || 'unknown',
  gitBranch: process.env.CF_PAGES_BRANCH || 'unknown',
  nodeVersion: process.version,
};
fs.writeFileSync('dist/build.info', `${JSON.stringify(info, null, 2)}\n`);
console.log(info);
