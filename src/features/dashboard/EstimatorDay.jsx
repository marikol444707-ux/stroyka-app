import React from 'react';
import {BookOpen, ChevronRight, Files, Ruler, Scale} from 'lucide-react';
import {estimateKind, estimatePackage, isArchivedEstimate} from '../../utils/estimateUtils';
import {sameStoredProjectOwner} from '../estimates/projectEstimateOwnership';
import {estimateRegisterScope} from '../estimates/estimateProjectScope';
import './estimatorDay.css';

const icons = {'Проект / Обмеры':Ruler, 'Сверки смет':Scale, 'Сверка ЖПР':BookOpen};

export default function EstimatorDay({projects, estimates, openRegister, openProjectRegister, openTab,
  links, renderProject, limit, openAll, children}) {
  const {options} = estimateRegisterScope(projects);
  const items = Array.isArray(estimates) ? estimates.filter(e => e && !isArchivedEstimate(e) && !e.isTemplate) : [];
  return (
    <div className="day-grid estimator-day">
      <section className="day-focus" aria-label="Сверка объёмов">
        <div className="estimator-title">
          <h2>Сверка объёмов</h2>
          <nav aria-label="Рабочие разделы сметчика">
            <button type="button" onClick={openRegister}><Files aria-hidden="true" size={18}/>Сметы</button>
          </nav>
        </div>
        {!options.length && <p>Нет активных объектов</p>}
        {options.slice(0,limit).map(({label, value, project}) => {
          const versions = items.filter(e => sameStoredProjectOwner(project,e));
          return (
            <div key={value} className="estimator-object">
              {renderProject(project,label)}
              {versions.length > 0 && (
                <details className="estimator-versions">
                  <summary>Версии смет · {versions.length}</summary>
                  <ul>
                    {versions.map(e => (
                      <li key={e.id}>
                        <span>{estimatePackage(e)} · {estimateKind(e)}</span>
                        <strong>{e.version ? e.version + ' · ' : ''}{e.status || 'Черновик'}</strong>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="estimator-links" role="group" aria-label={'Сметы объекта: ' + label}>
                {links.map(link => {
                  const Icon = icons[link.tab] || Files;
                  return <button type="button" key={link.tab} onClick={event => openTab(event,project.id,link)}>
                    <Icon size={16} aria-hidden="true"/>{link.label}
                  </button>;
                })}
              </div>
              {openProjectRegister && <button className="estimator-open" type="button" onClick={() => openProjectRegister(project)}>
                Сметы по объекту <ChevronRight size={16} aria-hidden="true"/>
              </button>}
            </div>
          );
        })}
        {options.length > limit && <button type="button" className="estimator-open" onClick={openAll}>Все объекты ({options.length})</button>}
      </section>
      <section className="day-focus" aria-label="Контроль сметчика">
        <h2>Поручения и документы</h2>
        {children}
      </section>
    </div>
  );
}
