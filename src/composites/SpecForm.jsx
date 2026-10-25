import React,{useId} from 'react';
import {Field,Input,NumberInput,Textarea,Select,Checkbox} from '../ui';
/** Renders explicit domain field descriptors only; values remain opaque to infrastructure. */
export function SpecForm({fields=[],value={},onChange,disabled=false}){
  const prefix=useId();
  const set=(name,next)=>onChange({...value,[name]:next});
  return <div className="spec-form">{fields.map(field=>{const current=value[field.name]??field.default??'';const props={id:`${prefix}-${field.name}`,disabled:disabled||field.readOnly,required:field.required};let input;
    if(field.type==='boolean'||field.type==='bool')input=<Checkbox checked={!!current} disabled={props.disabled} label={field.label||field.name} onChange={event=>set(field.name,event.target.checked)}/>;
    else if(field.options)input=<Select {...props} value={current} options={field.options} onChange={event=>set(field.name,event.target.value)}/>;
    else if(['number','integer','int','float'].includes(field.type))input=<NumberInput {...props} value={current} min={field.min} max={field.max} step={field.type==='integer'||field.type==='int'?1:'any'} onChange={event=>set(field.name,event.target.value===''?'':Number(event.target.value))}/>;
    else if(field.type==='textarea'||field.type==='string_list'||field.type==='json')input=<Textarea {...props} value={field.type==='string_list'?(Array.isArray(current)?current.join('\n'):current):field.type==='json'?(typeof current==='string'?current:JSON.stringify(current??{},null,2)):current} onChange={event=>set(field.name,event.target.value)}/>;
    else if(['string','text','url','password'].includes(field.type||'string'))input=<Input {...props} type={field.type==='password'?'password':field.type==='url'?'url':'text'} value={current} onChange={event=>set(field.name,event.target.value)}/>;
    else input=<p role="status">未支持字段类型：{field.type}，请使用原始参数编辑。</p>;
    return <Field key={field.name} label={field.type==='boolean'||field.type==='bool'?null:(field.label||field.name)}>{input}{field.help&&<small className="muted">{field.help}</small>}</Field>;})}{!fields.length&&<p className="muted">域尚未提供字段声明。</p>}</div>;
}
