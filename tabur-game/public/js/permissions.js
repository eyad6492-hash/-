export const PERMISSIONS = {
  'players.view': 'مشاهدة اللاعبين', 'players.details': 'مشاهدة بيانات اللاعبين', 'players.phones': 'مشاهدة أرقام الجوال', 'board.view': 'مشاهدة لوحة الصدارة',
  'players.manage': 'إدارة اللاعبين', 'players.ban': 'حظر لاعب', 'players.export': 'تصدير بيانات اللاعبين', 'reports.view': 'مشاهدة التقارير',
  'competitions.manage': 'إدارة المسابقات', 'points.manage': 'إدارة النقاط', 'settings.manage': 'إدارة إعدادات اللعبة', 'admins.manage': 'إدارة المشرفين',
  'resets.view': 'مشاهدة طلبات الاستعادة', 'resets.review': 'مراجعة طلبات الاستعادة', 'resets.accept': 'قبول طلبات الاستعادة', 'resets.reject': 'رفض طلبات الاستعادة', 'resets.link': 'إعادة تعيين كلمة مرور اللاعب',
};
export const ROLES = { super_admin: 'المسؤول الرئيسي', admin: 'مشرف إداري', moderator: 'مشرف متابعة' };
// A follow-up moderator can never be handed these, whoever creates the account
export const NOT_FOR_MODERATOR = ['admins.manage', 'settings.manage'];
