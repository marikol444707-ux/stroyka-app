import React from 'react';
import {ClipboardList, FileText, History, MessageCircle, Package} from 'lucide-react';
import './executorDay.css';

const history = ['history', 'История работ', History];
const documents = ['documents', 'Договор и акты', FileText];
const assignments = ['assignments', 'Мои поручения', ClipboardList];
const shift = {
  мастер: ['Мои наряды', history, ['materials', 'Мои материалы', Package]],
  бригадир: ['Смена бригады', assignments, ['companychat', 'Чат объекта', MessageCircle]],
  субподрядчик: ['Мои договоры', documents, history],
};

export default function ExecutorDay({role, onOpen, children}) {
  const [title, ...links] = shift[role] || ['Мои работы', history, assignments];
  return (
    <div className="executor-heading">
      <div>
        <h1>{title}</h1>
        <div className="executor-pay">{children}</div>
      </div>
      <nav aria-label="Быстрые переходы исполнителя">
        {links.map(([page, label, Icon]) => (
          <button key={page} type="button" onClick={() => onOpen(page)}>
            <Icon size={18} aria-hidden="true" />{label}
          </button>
        ))}
      </nav>
    </div>
  );
}
