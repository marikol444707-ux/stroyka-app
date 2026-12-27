import React from 'react';
import {CalendarDays, ChevronRight} from 'lucide-react';
import {moscowTime} from '../../utils/moscowTime';

export default function DeputyDay({deadlines, today, zone, onOpen, children}) {
  return (
    <div className="day-grid">
      <section className="day-focus" aria-label="Поручения и согласования">
        <h2>Поручения и согласования</h2>
        {children}
      </section>
      <section className="day-focus day-deadlines" aria-label="Сроки объектов">
        <h2>Сроки объектов</h2>
        {!deadlines.length && <p>У активных объектов нет указанных сроков.</p>}
        {deadlines.slice(0, 3).map(({project, date}) => (
          <button key={project.id} type="button" onClick={() => onOpen(project.id)}>
            <CalendarDays size={20} aria-hidden="true"/>
            <span>
              <strong>{project.name}</strong>
              <span data-overdue={date < today}>
                {date < today ? 'Срок истёк' : date === today ? 'Сегодня' : 'Срок'}
                {' · '}{moscowTime(project.deadline, false, zone)}
              </span>
            </span>
            <ChevronRight size={18} aria-hidden="true"/>
          </button>
        ))}
        <button type="button" className="day-all-projects" onClick={() => onOpen()}>
          Все объекты <ChevronRight size={18} aria-hidden="true"/>
        </button>
      </section>
    </div>
  );
}
