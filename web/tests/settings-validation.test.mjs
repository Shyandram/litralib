import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SettingsStore } from '../src/settings-store.mjs';
test('rejected account changes never leak a role or partial edit into memory or later writes',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'settings-validation-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=new SettingsStore(path.join(dir,'settings.json'));await store.initialize();
  const account=await store.createAccount({username:'test-user',role:'user',password:'long-test-password'});
  const before=structuredClone(store.accountById(account.id));
  for (const input of [{role:'editor',password:'x'},{displayName:'Changed',email:'invalid-email'}]) {
    await assert.rejects(store.updateAccount(account.id,input));
    assert.deepEqual(store.accountById(account.id),before);
  }
  await store.recordLogin(account.id);
  const reopened=new SettingsStore(store.filename);await reopened.initialize();
  assert.equal(reopened.accountById(account.id).role,'user');
  assert.equal(reopened.accountById(account.id).displayName,before.displayName);
});
