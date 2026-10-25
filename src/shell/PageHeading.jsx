import React from 'react';
import '../styles/page-heading.css';
/** Shared heading for formal product pages. */
export function PageHeading({title,description,actions}){
  return <header className="workspace-page-heading"><div><h1>{title}</h1>{description&&<p>{description}</p>}</div>{actions&&<div className="workspace-page-actions">{actions}</div>}</header>;
}
