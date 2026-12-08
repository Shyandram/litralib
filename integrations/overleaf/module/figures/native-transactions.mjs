// SPDX-License-Identifier: AGPL-3.0-only
import {createNativeTransactionClient} from '../audit/native-transactions.mjs'
export const createFigureNativeClient=options=>createNativeTransactionClient({...options,family:'figure',maxRequestBytes:2*1024*1024})
