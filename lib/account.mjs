import { error } from './service.mjs';

export async function accountInfo(store, user = null) {
  const profile = await store.get('profile', 'account');
  const name =
    profile?.display_name ||
    user?.user_metadata?.display_name ||
    user?.email?.split('@')[0] ||
    'Người dùng';
  return {
    id: user?.id || 'local',
    email: user?.email || null,
    display_name: String(name).slice(0, 80),
    mode: user ? 'supabase' : 'local',
    email_confirmed: Boolean(user?.email_confirmed_at),
    created_at: user?.created_at || null,
  };
}
export async function saveAccount(store, user, input) {
  if (!input || Array.isArray(input) || Object.keys(input).some((key) => key !== 'display_name'))
    throw error('Chỉ được cập nhật tên hiển thị.');
  if (
    typeof input.display_name !== 'string' ||
    !input.display_name.trim() ||
    input.display_name.trim().length > 80
  )
    throw error('Tên hiển thị cần từ 1 đến 80 ký tự.');
  await store.put('profile', {
    id: 'account',
    display_name: input.display_name.trim(),
    updated_at: new Date().toISOString(),
  });
  return accountInfo(store, user);
}
