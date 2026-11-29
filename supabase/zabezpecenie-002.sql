-- ============================================================
-- ZABEZPECENIE-002 (29. 11. 2026) — opravy z bezpečnostného auditu
--
--  1  PRESUN CT TERMÍNU: pri žiadosti o presun sa dalo rodné číslo
--     hádať bez obmedzenia (neúspešný pokus sa nezapočítal do limitu
--     a odpoveď prezradila, či rodné číslo sedí). → presun prejde len
--     s rodným číslom, ktoré lekár v tom istom prihlásení predtým
--     VYHĽADAL (vyhľadanie má limit, ktorý sa počíta). Stránka to tak
--     robí vždy, lekári rozdiel nepocítia.
--  2  ČÍSLO ŽIADOSTI: objednávka s číslom, ktoré už čaká v zásobníku,
--     sa dala vytvoriť (sestra potom dostala technickú chybu a pri
--     odstránení žiadosti sa zmazala žiadanka tej objednávky).
--  3  KONZULTÁCIE: z jedného pripojenia najviac 30 žiadostí za 24 hodín
--     (doteraz 5 za 15 minút = 480 denne, viac než denný strop 300 —
--     jeden človek vedel formulár na deň zablokovať).
--  4  HLÁSENIE HÁDANIA: nesprávne heslá lekárov a hľadania neznámych
--     rodných čísel sa zapisujú; pri 20 za hodinu príde personálu
--     e-mail (najviac raz za 12 hodín).
--  5  Údaj o poisťovni v CT žiadosti má obmedzenú dĺžku.
--
-- Idempotentné. Spúšťať PO zabezpecenie-001, ct-zasobnik-001 a konzultacie-004.
-- ============================================================

do $$
begin
  if to_regprocedure('ct_login_human_ok()') is null or to_regclass('public.ct_waitlist') is null
     or to_regprocedure('ct_doctor_request_move(text,text,text,text,text,date,time)') is null
     or to_regprocedure('consult_notify_new()') is null or to_regprocedure('health_event(text,boolean,text)') is null then
    raise exception 'ZABEZPECENIE-002: chýbajú predchádzajúce skripty (zabezpecenie-001, ct-zasobnik-001, konzultacie-004) — ste v projekte „USG objednavanie"?';
  end if;
end $$;

-- pomôcka: úprava existujúcej funkcie na mieste (raz — podľa značky)
create or replace function pg_temp.zab_patch(p_fn text, p_pattern text, p_repl text, p_marker text)
returns void language plpgsql as $f$
declare r record; v_def text; v_new text; n int := 0;
begin
  for r in select p.oid, p.prosrc from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = p_fn loop
    n := n + 1;
    if strpos(r.prosrc, p_marker) > 0 then continue; end if;
    v_def := pg_get_functiondef(r.oid);
    v_new := regexp_replace(v_def, p_pattern, p_repl);
    if v_new = v_def then
      raise exception 'ZABEZPECENIE-002: vo funkcii % sa nenašlo miesto na úpravu (%).', p_fn, p_marker;
    end if;
    execute v_new;
  end loop;
  if n = 0 then raise exception 'ZABEZPECENIE-002: funkcia % neexistuje.', p_fn; end if;
end $f$;

-- ------------------------------------------------------------
-- 1. presun CT termínu len po vyhľadaní rodného čísla v tom istom prihlásení
-- ------------------------------------------------------------
-- odtlačky rodných čísel, ktoré lekár v tomto prihlásení vyhľadal (najviac 20 posledných)
alter table ct_doctor_sessions add column if not exists rc_seen text[] not null default '{}';

-- Zapíše vyhľadané rodné číslo k prihláseniu. Rodné číslo, ktoré systém vôbec nepozná,
-- sa navyše zaznamená (bez samotného čísla) — veľa takých za hodinu znamená hádanie.
create or replace function ct_doctor_rc_note(p_token text, p_hash text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_known boolean; v_n int;
begin
  select p_hash = any(rc_seen) into v_known from ct_doctor_sessions where token = p_token::uuid;
  if v_known is null or v_known then return; end if;
  update ct_doctor_sessions set rc_seen = (array_prepend(p_hash, rc_seen))[1:20] where token = p_token::uuid;
  if not exists (select 1 from ct_orders where rc_hash = p_hash)
     and not exists (select 1 from ct_waitlist where rc_hash = p_hash) then
    perform health_event('ct-rc-miss', false, client_ip());
    select count(*) into v_n from health_events where source = 'ct-rc-miss' and at > now() - interval '1 hour';
    if v_n >= 20 then
      perform staff_alert('ct-rc-hadanie', 'CT pre lekárov: veľa hľadaní neznámych rodných čísel',
        '<p><b>Za poslednú hodinu sa na stránke CT pre lekárov ' || v_n || '-krát hľadalo rodné číslo, ktoré v systéme nie je.</b> '
        || 'Ak to nie sú preklepy vašich lekárov, niekto rodné čísla skúša: zmeňte heslo pre lekárov (Správa CT → Prístup pre lekárov) '
        || 'a zapnite tam overenie „nie som robot".</p>');
    end if;
  end if;
end $$;
revoke all on function ct_doctor_rc_note(text, text) from public, anon, authenticated;

do $$
begin
  perform pg_temp.zab_patch('ct_doctor_find_by_rc',
    E'v_h := ct_rc_hash\\(p_birth_number\\);',
    E'\\&\n  perform ct_doctor_rc_note(p_token, v_h); -- zabezpecenie-002:rc',
    'zabezpecenie-002:rc');
  perform pg_temp.zab_patch('ct_doctor_waitlist_by_rc',
    E'v_h := ct_rc_hash\\(p_birth_number\\);',
    E'\\&\n  perform ct_doctor_rc_note(p_token, v_h); -- zabezpecenie-002:rc',
    'zabezpecenie-002:rc');
  -- rovnaká odpoveď pri správnom aj nesprávnom rodnom čísle, kým ho lekár nevyhľadal
  perform pg_temp.zab_patch('ct_doctor_request_move',
    E'select \\* into v from ct_orders\\s+where id = coalesce\\(p_id, ''''\\)',
    E'if not exists (select 1 from ct_doctor_sessions s where s.token = p_token::uuid and ct_rc_hash(p_birth_number) = any(s.rc_seen)) then -- zabezpecenie-002:presun\n'
    || E'    raise exception ''Vyhľadajte, prosím, pacienta podľa rodného čísla znova a presun zopakujte.'';\n'
    || E'  end if;\n  \\&',
    'zabezpecenie-002:presun');
end $$;

-- ------------------------------------------------------------
-- 2. + 5. číslo žiadosti nesmie kolidovať so zásobníkom; dĺžka údaja o poisťovni
-- ------------------------------------------------------------
do $$
begin
  perform pg_temp.zab_patch('ct_doctor_create_order',
    E'raise exception ''Neplatné číslo objednávky\\.''; end if;',
    E'\\&\n  if exists (select 1 from ct_waitlist where id = p_id) then -- zabezpecenie-002:kolizia\n'
    || E'    raise exception ''Žiadosť s týmto číslom už existuje — odošlite ju, prosím, znova.'';\n'
    || E'  end if;\n'
    || E'  if length(coalesce(p_insurance, '''')) > 40 then raise exception ''Neplatný údaj o poisťovni.''; end if;',
    'zabezpecenie-002:kolizia');
  perform pg_temp.zab_patch('ct_doctor_waitlist_add',
    E'raise exception ''Neplatné číslo objednávky\\.''; end if;',
    E'\\&\n  if length(coalesce(p_insurance, '''')) > 40 then raise exception ''Neplatný údaj o poisťovni.''; end if; -- zabezpecenie-002:poistovna',
    'zabezpecenie-002:poistovna');
end $$;

-- ------------------------------------------------------------
-- 3. konzultácie: denný limit žiadostí z jedného pripojenia
-- ------------------------------------------------------------
-- Ako check_rate_limit, ale s 24-hodinovým oknom (kľúč sa ukladá s predponou „day:").
create or replace function check_rate_limit_day(p_key text, p_max int)
returns void
language plpgsql security definer set search_path = public as $$
declare v lookup_attempts%rowtype; k text := 'day:' || left(coalesce(p_key, ''), 110);
begin
  select * into v from lookup_attempts where key = k for update;
  if not found then
    insert into lookup_attempts (key, attempts) values (k, 1)
    on conflict (key) do update set attempts = lookup_attempts.attempts + 1;
    return;
  end if;
  if v.window_start < now() - interval '24 hours' then
    update lookup_attempts set window_start = now(), attempts = 1 where key = k;
    return;
  end if;
  if v.attempts >= p_max then
    raise exception 'Z vášho pripojenia dnes prišlo priveľa žiadostí. Skúste to, prosím, zajtra.';
  end if;
  update lookup_attempts set attempts = attempts + 1 where key = k;
end $$;
revoke all on function check_rate_limit_day(text, int) from public, anon, authenticated;

-- hodinové čistenie počítadiel: denné počítadlá nechať 25 hodín
create or replace function purge_rate_limits()
returns integer
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from lookup_attempts
  where (key not like 'day:%' and window_start < now() - interval '1 hour')
     or window_start < now() - interval '25 hours';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function purge_rate_limits() from public, anon, authenticated;

do $$
begin
  -- adresa sa do denného počítadla ukladá len ako odtlačok
  perform pg_temp.zab_patch('consult_submit',
    E'if v_ipkey <> '''' then perform check_rate_limit\\(''konz-ip:'' \\|\\| v_ipkey, 5\\); end if;',
    E'\\&\n  if v_ipkey <> '''' then perform check_rate_limit_day(''konz:'' || md5(v_ipkey), 30); end if; -- zabezpecenie-002:den',
    'zabezpecenie-002:den');
end $$;

-- ------------------------------------------------------------
-- 4. nesprávne heslá lekárov: záznam a upozornenie personálu
-- ------------------------------------------------------------
create or replace function ct_login_fail_note()
returns void
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  perform health_event('ct-login-fail', false, client_ip());
  select count(*) into v_n from health_events where source = 'ct-login-fail' and at > now() - interval '1 hour';
  if v_n >= 20 then
    perform staff_alert('ct-heslo', 'CT pre lekárov: veľa nesprávnych pokusov o heslo',
      '<p><b>Za poslednú hodinu bolo na stránke CT pre lekárov ' || v_n || ' nesprávnych pokusov o heslo.</b> '
      || 'Ak to nie sú vaši lekári, niekto heslo háda: zmeňte ho (Správa CT → Prístup pre lekárov) '
      || 'a zapnite tam overenie „nie som robot".</p>');
  end if;
end $$;
revoke all on function ct_login_fail_note() from public, anon, authenticated;

do $$
begin
  perform pg_temp.zab_patch('ct_doctor_login',
    E'return jsonb_build_object\\(''ok'', false, ''error'', ''Nesprávne heslo\\.''\\);',
    E'perform ct_login_fail_note(); -- zabezpecenie-002:heslo\n    \\&',
    'zabezpecenie-002:heslo');
end $$;

notify pgrst, 'reload schema';

-- ------------------------------------------------------------
-- kontrola
-- ------------------------------------------------------------
do $$
declare m record;
begin
  for m in select * from (values
      ('ct_doctor_find_by_rc', 'zabezpecenie-002:rc'), ('ct_doctor_waitlist_by_rc', 'zabezpecenie-002:rc'),
      ('ct_doctor_request_move', 'zabezpecenie-002:presun'), ('ct_doctor_create_order', 'zabezpecenie-002:kolizia'),
      ('ct_doctor_waitlist_add', 'zabezpecenie-002:poistovna'), ('consult_submit', 'zabezpecenie-002:den'),
      ('ct_doctor_login', 'zabezpecenie-002:heslo')) as t(fn, marker) loop
    if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = m.fn and strpos(prosrc, m.marker) > 0) then
      raise exception 'ZABEZPECENIE-002: úprava funkcie % (%) sa neaplikovala.', m.fn, m.marker;
    end if;
  end loop;
  if has_function_privilege('anon', 'ct_doctor_rc_note(text,text)', 'execute') or has_function_privilege('authenticated', 'ct_doctor_rc_note(text,text)', 'execute')
     or has_function_privilege('anon', 'check_rate_limit_day(text,int)', 'execute') or has_function_privilege('authenticated', 'check_rate_limit_day(text,int)', 'execute')
     or has_function_privilege('anon', 'ct_login_fail_note()', 'execute') or has_function_privilege('authenticated', 'ct_login_fail_note()', 'execute')
     or has_function_privilege('anon', 'purge_rate_limits()', 'execute') then
    raise exception 'ZABEZPECENIE-002: servisné funkcie sú dostupné zvonka.';
  end if;
  if not has_function_privilege('anon', 'ct_doctor_request_move(text,text,text,text,text,date,time)', 'execute')
     or not has_function_privilege('anon', 'consult_submit(text,integer,text,jsonb,jsonb,text,text,text,text,boolean)', 'execute') then
    raise exception 'ZABEZPECENIE-002: stránkam sa stratil prístup k funkciám — skript nedobehol správne.';
  end if;
end $$;

select 'ZABEZPECENIE-002 OK' as vysledok,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%zabezpecenie-002:%') as upravenych_funkcii,
  coalesce((select value from settings where key = 'mfa_enforce'), 'off') as druhy_faktor_vynuteny;
