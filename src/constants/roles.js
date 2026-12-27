export const ROLES = {
  директор: ['dashboard','projects','assignments','clients','warehouse','pricelists','supply','accounting','analytics','personnel','users','crm','site','activitylog','companychat','estimates','settings','myexpenses'],
  зам_директора: ['dashboard','projects','assignments','clients','warehouse','pricelists','supply','analytics','accounting','personnel','users','crm','site','activitylog','companychat','estimates','settings','myexpenses'],
  главный_инженер: ['dashboard','projects','assignments','warehouse','supply','personnel','companychat','estimates','weather','myexpenses'],
  прораб: ['projects','assignments','estimates','supply','warehouse','companychat','weather','myexpenses','dashboard'],
  кладовщик: ['warehouse','assignments','supply','companychat','myexpenses','dashboard'],
  бухгалтер: ['dashboard','accounting','assignments','supply','personnel','companychat','settings','myexpenses'],
  снабженец: ['warehouse','assignments','supply','companychat','myexpenses','dashboard'],
  стройконтроль: ['projects','assignments','companychat'],
  менеджер_crm: ['crm','site','companychat'],
  сметчик: ['estimates','projects','assignments','companychat','myexpenses','dashboard'],
  субподрядчик: ['works','assignments','materials','history','documents','supply','companychat','myexpenses'],
  мастер: ['works','assignments','materials','history','documents','supply','companychat','myexpenses'],
  бригадир: ['works','assignments','materials','history','documents','supply','companychat','myexpenses'],
  технадзор: ['projects','assignments','companychat'],
  заказчик: ['client_view'],
  поставщик: ['supplier_view'],
  system_owner: ['system_view'],
  platform_admin: ['system_view'],
  platform_support: ['system_view'],
  billing_admin: ['system_view'],
  account_owner: ['account_view'],
  account_admin: ['account_view'],
};

export const ROLE_LABELS = {
  директор:'👑 Директор', зам_директора:'🏢 Зам. директора',
  главный_инженер:'⚙️ Гл. инженер', прораб:'🔨 Прораб',
  кладовщик:'📦 Кладовщик', бухгалтер:'💰 Бухгалтер',
  снабженец:'🚛 Снабженец', стройконтроль:'🔍 Стройконтроль',
  менеджер_crm:'🤝 Менеджер CRM', мастер:'👷 Мастер',
  сметчик:'📊 Сметчик', субподрядчик:'🔩 Субподрядчик', бригадир:'👷 Бригадир',
  технадзор:'🔎 Технадзор', заказчик:'🏠 Заказчик', поставщик:'🏭 Поставщик',
  system_owner:'⚙️ Владелец платформы',
  platform_admin:'🧭 Администратор платформы',
  platform_support:'🛟 Поддержка платформы',
  billing_admin:'💳 Биллинг платформы',
  account_owner:'🏢 Владелец аккаунта',
  account_admin:'🧭 Админ аккаунта',
};

export const ROLE_GROUPS = [
  {key:'руководство',label:'Руководство',roles:['директор','зам_директора'],color:'#f97316'},
  {key:'инженер',label:'Инженерный состав',roles:['главный_инженер','прораб'],color:'#8b5cf6'},
  {key:'контроль',label:'Стройконтроль',roles:['стройконтроль'],color:'#06b6d4'},
  {key:'рабочие',label:'Мастера и бригадиры',roles:['мастер','бригадир'],color:'#ec4899'},
  {key:'субподрядчики',label:'Субподрядчики',roles:['субподрядчик'],color:'#f59e0b'},
  {key:'снабжение',label:'Снабжение',roles:['кладовщик','снабженец'],color:'#10b981'},
  {key:'бухгалтерия',label:'Бухгалтерия',roles:['бухгалтер'],color:'#6b7280'},
  {key:'сметчики',label:'Сметчики',roles:['сметчик'],color:'#3b82f6'},
  {key:'crm',label:'CRM',roles:['менеджер_crm'],color:'#8b5cf6'},
  {key:'технадзор',label:'Технадзор',roles:['технадзор'],color:'#ef4444'},
  {key:'заказчики',label:'Заказчики',roles:['заказчик'],color:'#06b6d4'},
  {key:'поставщики',label:'Поставщики',roles:['поставщик'],color:'#f59e0b'},
];

// Roles administered inside a construction company; platform and supplier access have separate flows.
// Roles that cannot work until the invitation names at least one company object.
export const PROJECT_OBJECT_ROLES = [
  'прораб', 'главный_инженер', 'технадзор', 'стройконтроль',
  'мастер', 'субподрядчик', 'бригадир', 'заказчик',
  'снабженец', 'кладовщик',
];

export const COMPANY_USER_ROLES = [
  'директор', 'зам_директора', 'бухгалтер', 'главный_инженер', 'сметчик',
  'прораб', 'снабженец', 'кладовщик', 'мастер', 'субподрядчик', 'бригадир',
  'заказчик', 'технадзор', 'стройконтроль', 'менеджер_crm',
];
