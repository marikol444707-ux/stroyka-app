export function canCreateAssignment(user) {
  return ['директор', 'зам_директора', 'главный_инженер', 'прораб', 'сметчик', 'снабженец', 'кладовщик', 'бухгалтер'].includes(user?.role || '');
}
