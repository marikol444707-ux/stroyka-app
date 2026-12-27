import React from 'react';
import {ClipboardCheck, Camera, Files, MessageSquareWarning} from 'lucide-react';
import {CONSTRUCTION_CONTROL_MENU} from '../features/app-shell/roleMenus';
import './controlDay.css';

const icons = {works:ClipboardCheck, photos:Camera, remarks:MessageSquareWarning, documents:Files};

export default function ControlDay({objects, selected, onProject, section, onSection, counts, pending, saving, draft}) {
  return (
    <section className="control-day" aria-label="Проверка качества">
      <h2>Проверка качества</h2>
      {objects.length > 1 ? (
        <label>Объект
          <select aria-label="Объект" value={selected.id} disabled={saving} onChange={e=>onProject(e.target.value)}>
            {objects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          {draft && <span role="status">При смене объекта черновик предписания будет очищен</span>}
        </label>
      ) : selected && <p><b>{selected.name}</b>{selected.status && ' · ' + selected.status}</p>}
      <nav aria-label="Меню">
        {CONSTRUCTION_CONTROL_MENU.map(({id,label})=>{
          const Icon = icons[id];
          return (
            <button key={id} type="button" aria-label={label} disabled={!selected}
              aria-current={section === id ? 'page' : undefined} onClick={()=>onSection(id)}>
              <Icon aria-hidden="true" size={20}/>
              {selected && <strong>{counts[id]}</strong>}
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
      {pending > 0 && <button type="button" className="control-review" onClick={()=>onSection('remarks')}>
        На проверке · {pending}
      </button>}
    </section>
  );
}
