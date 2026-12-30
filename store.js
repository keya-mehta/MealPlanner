/* Sign-in, family membership and shared storage for the weekly menu, on Supabase. */
const URL_ = 'https://uxwotxmoykivdrhccvvm.supabase.co';
const KEY = 'sb_publishable_Ru3v_QdPli2A-fUn5P7Bpw__CD3-6pV'; // publishable: safe in public code, access is enforced by row level security

window.menuStore = (() => {
  const sb = supabase.createClient(URL_, KEY);
  const $ = i => document.getElementById(i);
  let family = null, me = null, channel = null, started = false, readyDb;
  const ready = new Promise(r => readyDb = r);
  const inviteUrl = () => location.origin + location.pathname + '#join-' + family.code;

  /* An invite link keeps its code until the person has signed in */
  const m = location.hash.match(/^#join-([0-9a-z]+)$/i);
  if (m) { try { localStorage.setItem('invite', m[1]) } catch {} history.replaceState(null, '', location.pathname) }
  const invite = () => { try { return localStorage.getItem('invite') || '' } catch { return '' } };

  /* Shared data */
  const subs = new Set();
  let pending = 0, edits = 0, timer = 0;
  const refresh = (wait = 200) => { clearTimeout(timer); timer = setTimeout(() => subs.forEach(s => s.load()), wait) };
  const ok = r => { if (r.error) throw r.error; return r.data };
  const write = async q => ok(await q);

  function subscribe(fetcher, next) {
    let live = true;
    const s = { async load() {
      if (pending) return;
      const at = edits;
      try {
        const v = await fetcher();
        if (live && at === edits && !pending) next(v); else if (live) refresh();
      } catch { if (live) setTimeout(() => live && s.load(), 5000) }
    } };
    subs.add(s); s.load();
    return () => { live = false; subs.delete(s) };
  }
  const fresh = { metadata: { fromCache: false } };
  const db = {
    begin() { pending++; edits++ },
    end() { if (!--pending) refresh() },
    doc(path) {
      const [kind, id] = path.split('/');
      if (kind === 'dishes') return {
        id,
        set: d => write(sb.from('dishes').upsert({ id, family_id: family.id, name: d.name, meals: d.meals })),
        delete: () => write(sb.from('dishes').delete().eq('id', id))
      };
      const get = async () => {
        const r = ok(await sb.from('weeks').select('slots').eq('week', id).maybeSingle());
        return { exists: !!r, data: () => r, ...fresh };
      };
      return {
        set: d => write(sb.from('weeks').upsert({ family_id: family.id, week: id, slots: d.slots })),
        update: d => write(sb.rpc('patch_week', { w: id, changes: d.slots })),
        onSnapshot: next => subscribe(get, next)
      };
    },
    collection: () => ({
      doc: () => ({ id: crypto.randomUUID() }),
      onSnapshot: next => subscribe(async () => {
        const rows = ok(await sb.from('dishes').select('id,name,meals'));
        return { docs: rows.map(r => ({ id: r.id, data: () => r })), ...fresh };
      }, next)
    })
  };

  /* Screens */
  const show = v => { document.body.dataset.view = v };
  const say = (id, t) => { $(id).textContent = t || '' };
  let mode = 'in';
  function setMode(x) {
    mode = x; const up = x === 'up';
    $('authh').textContent = up ? 'Create your account' : 'Sign in';
    $('authgo').textContent = up ? 'Create account' : 'Sign in';
    $('authswap').textContent = up ? 'I already have an account' : 'Create an account';
    $('apass').autocomplete = up ? 'new-password' : 'current-password';
    say('autherr');
  }
  const friendly = e => {
    const t = e?.message || '';
    if (/invalid login/i.test(t)) return 'That email and password do not match an account.';
    if (/already registered/i.test(t)) return 'That email already has an account. Sign in instead.';
    if (/not confirmed/i.test(t)) return 'This email has not been confirmed yet. Open the confirmation email first.';
    if (/fetch|network/i.test(t)) return 'No connection. Check your internet and try again.';
    return t || 'Something went wrong. Try again.';
  };
  const busy = async (form, fn) => {
    const bs = form.querySelectorAll('button'); bs.forEach(b => b.disabled = true);
    try { await fn() } finally { bs.forEach(b => b.disabled = false) }
  };

  async function enter() {
    const r = await sb.from('members').select('name,user_id,families(id,name,code)').eq('user_id', me.id).maybeSingle();
    if (r.error) { show('wait'); say('waitmsg', 'Your menu cannot be reached. Trying again.'); setTimeout(() => me && enter(), 5000); return }
    if (!r.data) {
      $('jcode').value = invite();
      show('join'); return;
    }
    family = r.data.families; try { localStorage.removeItem('invite') } catch {}
    show('app');
    if (started) return; started = true;
    channel = sb.channel('family')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dishes' }, () => refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'weeks' }, () => refresh())
      .subscribe(s => { if (s === 'SUBSCRIBED') refresh() });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(0) });
    window.addEventListener('online', () => refresh(0));
    readyDb(db);
  }

  function start() {
    setMode(invite() ? 'up' : 'in');
    $('authswap').onclick = () => setMode(mode === 'in' ? 'up' : 'in');
    $('authf').onsubmit = e => {
      e.preventDefault(); say('autherr');
      const c = { email: $('aemail').value.trim(), password: $('apass').value };
      if (!c.email || c.password.length < 8) { say('autherr', 'Enter your email and a password of at least 8 characters.'); return }
      busy(e.target, async () => {
        const r = mode === 'up'
          ? await sb.auth.signUp({ ...c, options: { emailRedirectTo: location.origin + location.pathname } })
          : await sb.auth.signInWithPassword(c);
        if (r.error) say('autherr', friendly(r.error));
        else { $('apass').value = ''; if (!r.data.session) say('autherr', 'Check your email for a confirmation link, then sign in here.') }
      });
    };
    const need = () => { const n = $('jname').value.trim(); if (!n) say('joinerr', 'Enter your name first, so your family knows who joined.'); return n };
    $('joinf').onsubmit = e => {
      e.preventDefault(); say('joinerr'); const n = need(); if (!n) return;
      const code = $('jcode').value.trim(); if (!code) { say('joinerr', 'Enter the family code.'); return }
      busy(e.target, async () => {
        const r = await sb.rpc('join_family', { invite: code, member_name: n });
        if (r.error) say('joinerr', friendly(r.error)); else if (!r.data) say('joinerr', 'No family has that code. Check it and try again.'); else await enter();
      });
    };
    $('makef').onsubmit = e => {
      e.preventDefault(); say('joinerr'); const n = need(); if (!n) return;
      const f = $('fname').value.trim(); if (!f) { say('joinerr', 'Give your family menu a name.'); return }
      busy(e.target, async () => {
        const r = await sb.rpc('create_family', { family_name: f, member_name: n });
        if (r.error) say('joinerr', friendly(r.error)); else await enter();
      });
    };
    const out = async () => { await sb.auth.signOut({ scope: 'local' }); location.reload() };
    $('joinout').onclick = out; $('fout').onclick = out;

    const fill = async () => {
      const [f, l] = await Promise.all([sb.from('families').select('id,name,code').maybeSingle(), sb.from('members').select('name,user_id').order('joined_at')]);
      if (f.data) family = f.data;
      $('famh').textContent = family.name; $('fcode').textContent = family.code.replace(/(.{4})(?=.)/g, '$1 ');
      $('flist').textContent = (l.data || []).map(x => x.name + (x.user_id === me.id ? ' (you)' : '')).join(', ');
    };
    $('fam').onclick = () => { say('fmsg'); $('fleave').textContent = 'Leave family'; fill(); $('famd').showModal() };
    $('fcopy').onclick = async () => {
      try { await navigator.clipboard.writeText('Join our weekly menu: ' + inviteUrl()); say('fmsg', 'Invite link copied. Send it to your family.') }
      catch { say('fmsg', inviteUrl()) }
    };
    $('fnew').onclick = async () => { const r = await sb.rpc('new_code'); if (r.error) say('fmsg', friendly(r.error)); else { await fill(); say('fmsg', 'New code ready. The old code and link no longer work.') } };
    $('fleave').onclick = async e => {
      if (e.target.textContent !== 'Tap again to leave') { e.target.textContent = 'Tap again to leave'; say('fmsg', 'You will lose access until someone sends you the code again.'); return }
      const r = await sb.rpc('leave_family'); if (r.error) say('fmsg', friendly(r.error)); else location.reload();
    };

    sb.auth.onAuthStateChange((ev, session) => setTimeout(() => {
      const was = me; me = session?.user || null;
      if (!me) { if (started) location.reload(); else show('auth') }
      else if (was?.id !== me.id) { if (started) location.reload(); else enter() }
    }, 0));
  }
  return { start, ready };
})();
