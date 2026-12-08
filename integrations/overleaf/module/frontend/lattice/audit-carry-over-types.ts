// SPDX-License-Identifier: AGPL-3.0-only
// Structural host types; no desktop storage or native filesystem APIs.
export type AuditEntry = {path:string;key:string;bibtex:string;fingerprint?:string}
export type AuditResult = {before:string;[key:string]:unknown}
export type SavedAudit = {snapshot:string;fingerprint?:string;result:AuditResult;applied:boolean;kept?:boolean}
export type AuditReport = [string,SavedAudit][]
