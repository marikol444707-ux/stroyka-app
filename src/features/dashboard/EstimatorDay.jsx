import React from 'react';
import {BookOpen, ChevronRight, Files, Ruler, Scale} from 'lucide-react';
import {estimateKind, estimatePackage, isArchivedEstimate} from '../../utils/estimateUtils';
import {sameStoredProjectOwner} from '../estimates/projectEstimateOwnership';
import {estimateRegisterScope} from '../estimates/estimateProjectScope';
import './estimatorDay.css';

const icons = {'Проект / Обмеры':Ruler, 'Сверки смет':Scale, 'Сверка ЖПР':BookOpen};

const normalize = value => value.trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ');

export default function EstimatorDay({projects, estimates, openRegister, openProjectRegister, openTab,
  links, renderProject, limit, openAll, children}) {
  const [query, setQuery] = React.useState('');
  const [pages, setPages] = React.useState(1);
  const input = React.useRef(null);
  const {options} = React.useMemo(() => estimateRegisterScope(projects), [projects]);
  const term = normalize(query);
  const matches = term ? options.filter(({label}) => normalize(label).includes(term)) : options;
  const shown = pages * limit;
  const search = value => {
    setQuery(value);
    setPages(1);
  };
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
        {(options.length > 1 || query) && (
          <div className="estimator-search">
            <input type="search" ref={input} value={query} onChange={event=>search(event.target.value)}
              placeholder="Название объекта" aria-label="Поиск объекта для сверки"/>
            {query && <button type="button" onClick={()=>{ search(''); input.current.focus(); }}>Очистить поиск</button>}
            <span role="status">
              {term && options.length > 0 && (matches.length
                ? 'Найдено ' + matches.length + ' из ' + options.length
                : 'Объект не найден. Измените запрос.')}
            </span>
          </div>
        )}
        {matches.slice(0,shown).map(({label, value, project}) => {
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
        {term && matches.length > shown && (
          <button type="button" className="estimator-open" onClick={()=>setPages(count=>count+1)}>
            Показать ещё {Math.min(limit, matches.length - shown)} · {shown} из {matches.length}
          </button>
        )}
        {options.length > limit && <button type="button" className="estimator-open" onClick={openAll}>Все объекты ({options.length})</button>}
      </section>
      <section className="day-focus" aria-label="Контроль сметчика">
        <h2>Поручения и документы</h2>
        {children}
      </section>
    </div>
  );
}
