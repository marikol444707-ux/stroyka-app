import { daysInMonthFor } from '../appRuntimeUtils';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[c]);
const positiveId = value => Number.isSafeInteger(Number(value)) && Number(value)>0;

export function buildTimesheetDraft({ form, companyId, month, profile, staff, marks }) {
  const days = daysInMonthFor(month);
  if (!['Т-12','Т-13'].includes(form) || !days.length || !positiveId(companyId)
    || Number(profile?.companyId)!==Number(companyId) || !String(profile?.fullName || profile?.shortName || '').trim()
    || !Array.isArray(staff) || !Array.isArray(marks)) throw new Error('incomplete data');
  const ids = new Set();
  for (const row of staff) {
    if (!positiveId(row?.id) || Number(row.companyId)!==Number(companyId) || ids.has(Number(row.id))
      || !String(row.name || '').trim()) throw new Error('staff scope');
    ids.add(Number(row.id));
  }
  const byStaff = new Map();
  for (const mark of marks) {
    if (!ids.has(Number(mark?.staffId)) || !days.includes(mark.day) || (mark.month && mark.month!==month))
      throw new Error('mark scope');
    const id=Number(mark.staffId);
    if (!byStaff.has(id)) byStaff.set(id,new Set());
    byStaff.get(id).add(mark.day);
  }
  const roster=staff.filter(row=>byStaff.has(Number(row.id))
    || ((!/^\d{4}-\d{2}-\d{2}$/.test(row.hiredDate||'') || row.hiredDate<=days.at(-1))
    && (!/^\d{4}-\d{2}-\d{2}$/.test(row.firedDate||'') || row.firedDate>=days[0])));
  if (!roster.length) throw new Error('empty roster');
  const table = (part, title) => {
    const rows = roster.map((row,index)=>{
      const marked=byStaff.get(Number(row.id))||new Set();
      const count=part.filter(day=>marked.has(day)).length;
      return '<tr><td rowspan="2">'+(index+1)+'</td><td rowspan="2">'+esc(row.name)+'<br>'+esc(row.role)+'</td>'
        +'<td rowspan="2"></td><td>Отметка</td>'+part.map(day=>'<td>'+(marked.has(day)?'✓':'')+'</td>').join('')
        +'<td>'+count+'</td><td></td></tr><tr><td>Часы</td>'+part.map(()=>'<td></td>').join('')
        +'<td></td><td></td></tr>';
    }).join('');
    return '<h3>'+title+'</h3><table style="width:100%;border-collapse:collapse;font-size:10px" border="1" cellpadding="3"><thead><tr>'
      +'<th>№</th><th>Ф.И.О., должность</th><th>Таб. №</th><th>Вид</th>'
      +part.map(day=>'<th>'+Number(day.slice(-2))+'</th>').join('')
      +'<th>Отмечено дней</th><th>Часы всего</th></tr></thead><tbody>'+rows+'</tbody></table>';
  };
  return '<h2>'+form+' — черновик табеля учёта рабочего времени</h2>'
    +'<p>Организация: '+esc(profile.fullName||profile.shortName)+'<br>ОКПО: '+esc(profile.okpo)
    +'<br>Подразделение: __________ &nbsp; № документа: __________ &nbsp; Дата: __________</p>'
    +'<p>Период: '+esc(days[0])+' — '+esc(days.at(-1))+'</p>'
    +'<p><b>Черновик для проверки ответственным лицом.</b> ✓ — зарегистрированная отметка присутствия, не код рабочего времени. Пустая ячейка не означает неявку. Часы, причины, коды и табельные номера в источнике не подтверждены; заполните их перед утверждением.</p>'
    +table(days.slice(0,15),'I половина месяца')+table(days.slice(15),'II половина месяца')
    +'<h3>Итого за месяц</h3><table style="width:100%;border-collapse:collapse;font-size:10px" border="1" cellpadding="4">'
    +'<thead><tr><th>Сотрудник</th><th>Дней с отметкой</th><th>Часы</th><th>Сверхурочные / ночные / праздничные</th><th>Неявки / причина / код</th><th>Выходные</th></tr></thead><tbody>'
    +roster.map(row=>'<tr><td>'+esc(row.name)+'</td><td>'+(byStaff.get(Number(row.id))?.size||0)+'</td><td></td><td></td><td></td><td></td></tr>').join('')
    +'</tbody></table>'
    +(form==='Т-12'?'<h3>Раздел 2. Расчёт с персоналом по оплате труда</h3><p>Не заполнен: данные для расчёта не подтверждены. Заполняется отдельно ответственным лицом.</p>':'<p>Данные для начисления (код оплаты, счёт): __________</p>')
    +'<p>Ответственное лицо __________ &nbsp; Руководитель подразделения __________ &nbsp; Кадровая служба __________</p>';
}
