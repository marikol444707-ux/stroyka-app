import React from 'react';

const MAIN = 'Основной склад';
export const DESTINATION_ROLES = ['директор', 'зам_директора', 'главный_инженер', 'снабженец'];
export const defaultDestination = project => project === MAIN ? 'main' : 'object';
export const destinationLabel = (project, target) =>
  (target || defaultDestination(project)) === 'main' ? MAIN : project ? 'Склад объекта «' + project + '»' : 'Склад объекта';

export default function SupplyDestinationField({project, role, value, onChange, disabled, style}) {
  if (!project) return null;
  if (!DESTINATION_ROLES.includes(role) || project === MAIN || !onChange)
    return <p style={{margin:'4px 0',overflowWrap:'anywhere'}}>Куда доставить: {destinationLabel(project, value)}</p>;
  return <label style={{display:'block',minWidth:0,margin:'8px 0'}}>Куда доставить
    <select aria-label="Куда доставить" value={value || defaultDestination(project)}
      disabled={disabled} onChange={event => onChange(event.target.value)}
      style={{...style, display:'block',width:'100%',maxWidth:'100%',minWidth:0,boxSizing:'border-box'}}>
      <option value="object">{destinationLabel(project, 'object')}</option>
      <option value="main">{MAIN}</option>
    </select>
  </label>;
}
