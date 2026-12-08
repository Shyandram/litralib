// SPDX-License-Identifier: AGPL-3.0-only
import getMeta from '@/utils/meta'
import {createTemplatePreferences} from './checklist-template-preferences.mjs'
export const checklistTemplatePreferences=createTemplatePreferences({owner:()=>getMeta('ol-user')?.id,storage:()=>{try{return window.localStorage}catch{return null}}})
