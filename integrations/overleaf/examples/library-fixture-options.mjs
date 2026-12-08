// SPDX-License-Identifier: AGPL-3.0-only
import path from 'node:path'
import crypto from 'node:crypto'
export function libraryFixtureOptions(dataDir,ports,publicPath){
  return {dataDir,pdfDir:path.join(dataDir,'pdfs'),piAgentDir:path.join(dataDir,'pi-agent'),
    // A Writer trial must neither use host Pi auth nor launch host agent/model tools.
    piSdkPath:path.join(dataDir,'disabled-pi-sdk.mjs'),piSandboxCommand:path.join(dataDir,'disabled-pi-sandbox'),
    codexCommand:path.join(dataDir,'disabled-codex'),manimPython:path.join(dataDir,'disabled-manim'),
    host:'127.0.0.1',port:ports.library,publicOrigin:'',
    writingBase:ports.origin+publicPath,password:crypto.randomBytes(24).toString('base64url'),passwordHash:'',sessionSecret:crypto.randomBytes(32).toString('base64url')}
}
