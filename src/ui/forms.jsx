import React,{useEffect,useId,useRef,useState} from 'react';
import {Icon} from './icons';

export const Button = ({ children, variant='secondary', size='', icon,className='', ...props }) => <button className={`btn ${variant} ${size} ${className}`} type="button" {...props}>{icon && <Icon name={icon}/>} {children}</button>;

export const Input = ({className='',...props}) => <input className={`input ${className}`} {...props}/>;

export const Textarea = props => <textarea className="input" rows={3} {...props}/>;

export const NumberInput = props => <Input type="number" {...props}/>;

export const Select = ({ options, ...props }) => <select className="input" {...props}>{options.map(o => <option key={typeof o === 'string' ? o : o.value} value={typeof o === 'string' ? o : o.value}>{typeof o === 'string' ? o : o.label}</option>)}</select>;

export function ComboBox({ options, ...props }) { const id=useId(); return <><Input list={id} {...props}/><datalist id={id}>{options.map(o=><option key={o} value={o}/>)}</datalist></>; }

export const Switch = ({ checked, onChange, label }) => <label className="switch-label"><button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked?'on':''}`} onClick={()=>onChange(!checked)}><span/></button>{label}</label>;

export const Checkbox = ({ label, ...props }) => <label className="check"><input type="checkbox" {...props}/><span>{label}</span></label>;

export function Field({ label, help, error, children }) { const id=useId(); return <div className={`field ${error?'invalid':''}`}><label htmlFor={id}>{label}</label>{React.isValidElement(children)?React.cloneElement(children,{id,'aria-describedby':help||error?`${id}-help`:undefined,'aria-invalid':!!error}):children}{(help||error)&&<small id={`${id}-help`}>{error||help}</small>}</div>; }

/** 只负责文件选择；上传行为由 onFile 的调用方决定，组件不声明是否上传成功。 */
export function FileUpload({onFile,label='选择文件或拖放到此处',help='',accept,disabled=false}) {
  const [name,setName]=useState('');
  const receive=file=>{if(file&&!disabled){setName(file.name);onFile?.(file);}};
  return <label className="upload" aria-disabled={disabled} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();receive(e.dataTransfer.files[0]);}}><Icon name="upload" size={24}/><b>{name||label}</b>{help&&<small>{help}</small>}<input aria-label={label} type="file" accept={accept} disabled={disabled} onChange={e=>receive(e.target.files[0])}/></label>;
}
