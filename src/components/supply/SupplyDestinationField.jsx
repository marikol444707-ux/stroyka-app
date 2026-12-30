import React from 'react';
import { DESTINATION_ROLES, defaultDestination, destinationLabel } from '../../utils/deliveryWarehouse';

export { DESTINATION_ROLES, defaultDestination, destinationLabel };

export default function SupplyDestinationField({
  project, role, value, onChange, disabled, style, canEdit,
}) {
  if (!project) return null;
  const editable = Boolean(onChange) && (canEdit !== false) && DESTINATION_ROLES.includes(role) && project !== 'Основной склад';
  if (!editable) {
    return <p style={{margin:'4px 0', overflowWrap:'anywhere'}}>Куда доставить: {destinationLabel(project, value)}</p>;
  }
  return <label style={{display:'block', minWidth:0, margin:'8px 0'}}>Куда доставить
    <select aria-label="Куда доставить" value={value || defaultDestination(project)}
      disabled={disabled} onChange={event => onChange(event.target.value)}
      style={{...style, display:'block', width:'100%', maxWidth:'100%', minWidth:0, boxSizing:'border-box'}}>
      <option value="object">{destinationLabel(project, 'object')}</option>
      <option value="main">Основной склад</option>
    </select>
  </label>;
}
