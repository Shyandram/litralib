// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useState} from 'react'
export default function FigurePreview({report,use,session,current,uses}){
  const [image,setImage]=useState(null),[size,setSize]=useState(null),[error,setError]=useState('')
  useEffect(()=>{let live=true,url;const controller=new AbortController();setImage(null);setSize(null);setError('')
    void session.figureAsset(report,use.file,()=>live&&current(),controller.signal).then(blob=>{if(!live||!current())return;url=URL.createObjectURL(blob);setImage(url)}).catch(failure=>{if(live&&current())setError(failure.message)})
    return()=>{live=false;controller.abort();if(url)URL.revokeObjectURL(url)}
  },[session,report,use,current])
  return <div className="writer-figure-preview">{error?<p role="alert">{error}</p>:!image?<p role="status">Reading current figure…</p>:<img src={image} alt={'Preview of '+use.asset} onLoad={event=>setSize({width:event.currentTarget.naturalWidth,height:event.currentTarget.naturalHeight})} onError={()=>setError('The raster image cannot be decoded.')}/>}
    {size&&<><p>{size.width} × {size.height} pixels</p>{(uses||[use]).slice(0,20).map((entry,n)=><div key={n}>{uses&&<small>{entry.source}, line {entry.line}</small>}<p>{entry.widthInches?Math.round(size.width/entry.widthInches)+' DPI at the specified width':'DPI unknown: use a literal physical width without transforms to estimate it.'}</p></div>)}</>}
  </div>
}
