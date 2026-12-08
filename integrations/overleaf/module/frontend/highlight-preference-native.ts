// SPDX-License-Identifier: AGPL-3.0-only
import getMeta from '@/utils/meta'
import {createHighlightPreferenceStorage} from './highlight-preferences.mjs'
const store=createHighlightPreferenceStorage({owner:()=>getMeta('ol-user')?.id,storage:()=>{try{return window.localStorage}catch{return null}}})
export const readHighlightSetting=(key:string)=>store.read(key)
export const persistSetting=(key:string,value:string)=>store.write(key,value)
export const highlightPreferenceScope=()=>store.scope()
export const highlightPreferencesPersisted=()=>store.persisted()
