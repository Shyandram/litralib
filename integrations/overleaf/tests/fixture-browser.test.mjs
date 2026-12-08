import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {auditMount} from './fixture-browser.mjs'
test('Writer mount checks cover actual network routes and sockets while local image blobs have no mount path',()=>{
  const page=new EventEmitter(),audit=auditMount(page,'http://127.0.0.1:18320/writer/')
  for(const url of['http://127.0.0.1:18320/writer/Project/a/file/b','blob:http://127.0.0.1:18320/image-uuid'])page.emit('request',{url:()=>url})
  page.emit('websocket',{url:()=> 'ws://127.0.0.1:18320/writer/socket.io'});audit.assertScoped()
  page.emit('request',{url:()=> 'http://127.0.0.1:18320/Project/a/file/b'});assert.throws(()=>audit.assertScoped(),/must stay under Writer/)
})
