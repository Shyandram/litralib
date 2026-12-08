// SPDX-License-Identifier: AGPL-3.0-only
const messages=new Map(Object.entries({not_configured:'This metadata provider has not been configured.',invalid_identity:'A supported reference identity is required.',queue_busy:'The metadata queue is busy. Retry shortly.',queue_lost:'The metadata request lost its lease. Retry.',timeout:'The metadata request timed out.',unavailable:'Metadata is temporarily unavailable.',network:'The metadata provider could not be reached.',rate_limited:'The metadata provider is rate limited. Retry later.',redirect:'The metadata provider redirected the request; it was not followed.',malformed:'The metadata provider returned an unsupported response.',too_large:'The metadata response exceeds the supported size.'}))
export class AuditProviderError extends Error{
  constructor(code){super(messages.get(code)||messages.get('unavailable'));this.name='AuditProviderError';this.code=messages.has(code)?code:'unavailable'}
}
