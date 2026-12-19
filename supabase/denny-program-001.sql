-- ============================================================
-- DENNY-PROGRAM-001 (19. 12. 2026) — denný program e-mailom sestrám
--
-- Každé ráno príde na nastavené adresy zoznam pacientov objednaných
-- na ten deň — zvlášť pre USG, Angiologickú ambulanciu č. 1 a CT.
--
--  • Adresy, čas odoslania a to, či sa posiela aj poznámka, nastavuje
--    superadmin v správe pracoviska → Nastavenia → „Denný program
--    e-mailom". Po spustení skriptu je všetko VYPNUTÉ (žiadne adresy).
--  • Zoznam: čas, meno, dátum narodenia, telefón, vyšetrenie, lekár,
--    stav (pri USG aj platba). Poznámka / dôvod návštevy a údaje
--    o kontraste (zdravotné údaje) len ak to pri pracovisku zapnete.
--  • Zrušené objednávky v zozname nie sú. Deň bez pacientov = žiadny e-mail.
--  • Odosiela sa raz denne, do 5 minút po nastavenom čase. Pacient
--    pridaný alebo zrušený neskôr sa už v e-maile neprejaví.
--  • Ak brána e-mail neprijme, skúsi sa ešte raz; ak ani potom, zapíše
--    sa to medzi poruchy (ranná kontrola systému to oznámi personálu).
--  • Zmena príjemcov sa oznámi e-mailom na chránené adresy pracoviska
--    (notify_email, copy_email) a zapíše do auditu — poistka, keby
--    adresy zmenil niekto nepovolaný.
--
-- Idempotentné. Projekt „USG objednavanie".
-- ============================================================

do $$
begin
  if to_regclass('public.orders') is null or to_regclass('public.angio_orders') is null or to_regclass('public.ct_orders') is null
     or to_regprocedure('app_secret(text)') is null or to_regprocedure('email_header()') is null
     or to_regprocedure('health_event(text,boolean,text)') is null or to_regprocedure('check_rate_limit(text,integer)') is null then
    raise exception 'DENNY-PROGRAM-001: chýbajú predchádzajúce skripty — ste v projekte „USG objednavanie"?';
  end if;
end $$;

-- ------------------------------------------------------------
-- 1. nastavenie a záznam odoslaní (prístup len cez funkcie nižšie)
-- ------------------------------------------------------------
create table if not exists day_mail_config (
  clinic      text primary key check (clinic in ('usg', 'angio', 'ct')),
  recipients  text not null default '',          -- adresy oddelené čiarkou; prázdne = vypnuté
  send_time   time not null default '06:30',     -- čas v Bratislave
  with_notes  boolean not null default false,    -- poslať aj poznámku / dôvod návštevy (zdravotný údaj)
  updated_at  timestamptz not null default now(),
  updated_by  text not null default ''
);
create table if not exists day_mail_log (
  clinic      text not null,
  day         date not null,
  sent_at     timestamptz not null default now(),
  patients    integer not null default 0,
  recipients  integer not null default 0,
  req         bigint,                            -- číslo požiadavky na e-mailovú bránu
  attempts    integer not null default 1,
  status      text not null default 'sending',   -- sending | sent | failed | empty
  error       text not null default '',
  primary key (clinic, day)
);
alter table day_mail_config enable row level security;
alter table day_mail_log enable row level security;
revoke all on day_mail_config from public, anon, authenticated;
revoke all on day_mail_log from public, anon, authenticated;

-- ------------------------------------------------------------
-- 2. pomocné funkcie
-- ------------------------------------------------------------
-- „a@b.sk, c@d.sk; e@f.sk" → pole adries (malými písmenami, bez duplicít); neplatná adresa = chyba
create or replace function day_mail_recipients(p text)
returns text[]
language plpgsql immutable set search_path = public as $$
declare a text; v text[] := '{}';
begin
  foreach a in array regexp_split_to_array(lower(btrim(coalesce(p, ''))), '[,;[:space:]]+') loop
    continue when a = '';
    if length(a) > 254 or a !~ '^[^@[:space:],;<>"]+@[^@[:space:],;<>"]+\.[^@[:space:],;<>"]+$' then
      raise exception 'Adresa „%" nie je platný e-mail.', left(a, 80);
    end if;
    if not a = any(v) then v := array_append(v, a); end if;
  end loop;
  if cardinality(v) > 10 then raise exception 'Najviac 10 adries na jedno pracovisko.'; end if;
  return v;
end $$;

create or replace function day_mail_clinic_name(p_clinic text)
returns text language sql immutable set search_path = public as $$
  select case p_clinic when 'usg' then 'USG vyšetrenia' when 'angio' then 'Angiologická ambulancia č. 1' when 'ct' then 'CT pracovisko' else '' end;
$$;

-- pacienti dňa (bez zrušených), jednotne pre všetky tri pracoviská
create or replace function day_mail_rows(p_clinic text, p_day date)
returns table (t_from time, t_to time, patient text, birth date, phone text, exam text, doctor text, status text, note text)
language sql stable security definer set search_path = public as $$
  select o.slot_time, (o.slot_time + make_interval(mins => greatest(o.duration_min, 0)))::time, o.patient_name, o.birth_date, o.phone, o.exam_label, o.doctor,
    case o.status when 'new' then 'Nová' when 'confirmed' then 'Potvrdená' when 'done' then 'Vykonaná' when 'noshow' then 'Neprišiel' else o.status end
      || case when o.price > 0 then ' · ' || case when o.paid then 'zaplatené' else 'NEZAPLATENÉ' end || ' ' || replace(to_char(o.price, 'FM999990.00'), '.', ',') || ' €'
              else ' · bez platby' end,
    left(btrim(o.reason), 300)
  from orders o where p_clinic = 'usg' and o.slot_date = p_day and o.status <> 'rejected'
  union all
  select o.slot_time, (o.slot_time + make_interval(mins => greatest(o.duration_min, 0)))::time, o.patient_name, o.birth_date, o.phone, o.exam_label, o.doctor,
    case o.status when 'new' then 'Nová' when 'confirmed' then 'Potvrdená' when 'done' then 'Vykonané' when 'noshow' then 'Nedostavil sa' else o.status end,
    left(btrim(o.reason), 300)
  from angio_orders o where p_clinic = 'angio' and o.slot_date = p_day and o.status <> 'rejected'
  union all
  select o.slot_time, (o.slot_time + make_interval(mins => greatest(o.duration_min, 0)))::time, o.patient_name, o.birth_date, o.phone, o.exam_label, o.doctor,
    case o.status when 'new' then 'Nová' when 'confirmed' then 'Potvrdená' when 'done' then 'Vykonané' when 'noshow' then 'Nedostavil sa' else o.status end,
    concat_ws(' · ',
      nullif(left(btrim(o.reason), 300), ''),
      case when o.requested_by <> '' then 'objednal: ' || left(o.requested_by, 120) end,
      case when o.clinical ->> 'contrast' = 'true' then 'S KONTRASTOM'
             || case when o.clinical ->> 'labLater' = 'true' then ' (pacient prinesie čerstvý kreatinín)' else '' end
             || case when o.clinical ->> 'allergy' = 'ano' then ', ALERGIA na jódový kontrast' when o.clinical ->> 'allergy' = 'nevie' then ', alergia na kontrast: nevie sa' else '' end
             || case when o.clinical ->> 'metformin' = 'true' then ', užíva metformín' else '' end
           when o.clinical ->> 'contrast' = 'false' then 'bez kontrastu' end)
  from ct_orders o where p_clinic = 'ct' and o.slot_date = p_day and o.status <> 'rejected'
  order by 1, 3;
$$;

-- predmet a telo e-mailu; p_test = skúšobné odoslanie zo správy
create or replace function day_mail_build(p_clinic text, p_day date, p_with_notes boolean, p_test boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r record; v_rows text := ''; v_n int := 0; v_name text := day_mail_clinic_name(p_clinic);
  v_dow text := (array['Nedeľa', 'Pondelok', 'Utorok', 'Streda', 'Štvrtok', 'Piatok', 'Sobota'])[extract(dow from p_day)::int + 1];
  v_date text := v_dow || ' ' || to_char(p_day, 'FMDD. FMMM. YYYY');
  v_td text := 'padding:6px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top';
  v_th text := 'padding:6px 8px;border-bottom:2px solid #003d7c;text-align:left;font-size:12px;color:#64748b;text-transform:uppercase';
  v_phone text; v_link text; v_count text;
begin
  for r in select * from day_mail_rows(p_clinic, p_day) loop
    v_n := v_n + 1;
    v_phone := regexp_replace(coalesce(r.phone, ''), '[[:space:]]', '', 'g');
    v_phone := case when v_phone ~ '^\+4[0-9]{11}$' then substr(v_phone, 1, 4) || ' ' || substr(v_phone, 5, 3) || ' ' || substr(v_phone, 8, 3) || ' ' || substr(v_phone, 11)
                    else btrim(coalesce(r.phone, '')) end;
    v_rows := v_rows || '<tr>'
      || '<td style="' || v_td || ';white-space:nowrap"><b>' || to_char(r.t_from, 'HH24:MI') || '</b><br><span style="color:#64748b;font-size:12px">–' || to_char(r.t_to, 'HH24:MI') || '</span></td>'
      || '<td style="' || v_td || '"><b>' || html_escape(r.patient) || '</b>'
        || case when r.birth is not null then '<br><span style="color:#64748b;font-size:12px">nar. ' || to_char(r.birth, 'DD.MM.YYYY') || '</span>' else '' end
        || case when v_phone <> '' then '<br><span style="font-size:13px;white-space:nowrap">tel. ' || html_escape(v_phone) || '</span>' else '' end || '</td>'
      || '<td style="' || v_td || '">' || html_escape(r.exam)
        || case when coalesce(r.doctor, '') <> '' then '<br><span style="color:#64748b;font-size:12px">' || html_escape(r.doctor) || '</span>' else '' end || '</td>'
      || '<td style="' || v_td || '">' || html_escape(r.status) || '</td>'
      || case when p_with_notes then '<td style="' || v_td || ';font-size:13px">' || html_escape(coalesce(r.note, '')) || '</td>' else '' end
      || '</tr>';
  end loop;
  v_count := v_n || ' ' || case when v_n = 1 then 'pacient' when v_n between 2 and 4 then 'pacienti' else 'pacientov' end;
  v_link := 'https://objednanie.cievny.sk/sprava/' || case p_clinic when 'angio' then '#/angio1' when 'ct' then '#/ct' else '' end;
  return jsonb_build_object(
    'count', v_n,
    'subject', case when p_test then 'SKÚŠKA — ' else '' end || 'Program dňa — ' || v_name || ' — ' || to_char(p_day, 'DD.MM.YYYY') || ' (' || v_count || ')',
    'html', '<div style="font-family:Arial,sans-serif;max-width:820px;margin:auto;color:#0f172a">' || email_header()
      || case when p_test then '<p style="background:#fff7ed;border:1px solid #fdba74;border-radius:8px;padding:8px 12px;font-size:13px"><b>Skúšobné odoslanie</b> zo správy — takto bude vyzerať ranný e-mail.</p>' else '' end
      || '<h2 style="color:#003d7c;margin:0 0 4px">Program dňa — ' || html_escape(v_name) || '</h2>'
      || '<p style="font-size:16px;margin:0 0 14px"><b>' || v_date || '</b> · ' || v_count || '</p>'
      || case when v_n = 0 then '<p>Na tento deň nie sú objednaní žiadni pacienti.</p>'
         else '<table style="border-collapse:collapse;width:100%;font-size:14px;line-height:1.35"><thead><tr>'
           || '<th style="' || v_th || '">Čas</th><th style="' || v_th || '">Pacient</th>'
           || '<th style="' || v_th || '">Vyšetrenie / lekár</th><th style="' || v_th || '">Stav</th>'
           || case when p_with_notes then '<th style="' || v_th || '">Poznámka</th>' else '' end
           || '</tr></thead><tbody>' || v_rows || '</tbody></table>' end
      || '<p style="font-size:12px;color:#64748b;margin-top:16px;border-top:1px solid #e2e8f0;padding-top:10px">'
      || 'Stav k ' || to_char(now() at time zone 'Europe/Bratislava', 'DD.MM.YYYY HH24:MI') || '. Pacienti objednaní alebo zrušení neskôr tu už nie sú — aktuálny stav je v '
      || '<a href="' || v_link || '" style="color:#0057B8">správe objednávok</a>.<br>'
      || '<b>Dôverné</b> — správa obsahuje osobné údaje pacientov. Nepreposielajte ju a po použití ju zmažte.</p></div>');
end $$;

-- odoslanie cez e-mailovú bránu; null = brána nie je nastavená
create or replace function day_mail_post(p_to text[], p_subject text, p_html text)
returns bigint
language plpgsql security definer set search_path = public as $$
declare v_key text := app_secret('resend_api_key'); v_from text; v_req bigint;
begin
  if v_key like 'SEM\_%' or p_to is null or cardinality(p_to) = 0 then return null; end if;
  select value into v_from from settings where key = 'mail_from';
  if coalesce(v_from, '') = '' then v_from := 'NÚSCH Objednávanie <onboarding@resend.dev>'; end if;
  select net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
    body := jsonb_build_object('from', v_from, 'to', to_jsonb(p_to), 'subject', p_subject, 'html', p_html)) into v_req;
  return v_req;
end $$;

-- ------------------------------------------------------------
-- 3. pravidelná úloha (každých 5 minút)
-- ------------------------------------------------------------
create or replace function day_mail_tick(p_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_local timestamp := p_now at time zone 'Europe/Bratislava';
  v_day date := v_local::date;
  v_min int := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  c day_mail_config%rowtype; l day_mail_log%rowtype;
  v_code int; v_timeout boolean; v_has boolean; v_fail text; v_s int; v_to text[]; v_mail jsonb; v_req bigint; v_sent int := 0;
begin
  -- a) ako dopadli skoršie odoslania
  for l in select * from day_mail_log where status = 'sending' for update skip locked loop
    select r.status_code, coalesce(r.timed_out, false) into v_code, v_timeout from net._http_response r where r.id = l.req;
    v_has := found;
    if v_has and v_code between 200 and 299 and not v_timeout then
      update day_mail_log set status = 'sent', error = '' where clinic = l.clinic and day = l.day;
    elsif v_has or l.req is null or l.sent_at < p_now - interval '15 minutes' then
      v_fail := case when l.req is null then 'e-mailová služba nie je nastavená' when not v_has then 'brána odoslanie nepotvrdila'
                     when v_timeout then 'brána neodpovedala včas' else 'brána správu odmietla (kód ' || coalesce(v_code::text, '?') || ')' end;
      v_req := null;
      if l.attempts < 2 and l.day = v_day and l.req is not null then
        -- druhý pokus s aktuálnym zoznamom
        select * into c from day_mail_config where clinic = l.clinic;
        v_to := case when found then day_mail_recipients(c.recipients) else '{}'::text[] end;
        if cardinality(v_to) > 0 then
          v_mail := day_mail_build(l.clinic, l.day, c.with_notes);
          v_req := day_mail_post(v_to, v_mail ->> 'subject', v_mail ->> 'html');
        end if;
      end if;
      if v_req is not null then
        update day_mail_log set req = v_req, attempts = attempts + 1, sent_at = p_now, error = v_fail where clinic = l.clinic and day = l.day;
      else
        update day_mail_log set status = 'failed', error = v_fail where clinic = l.clinic and day = l.day;
        perform health_event('trigger:day_mail', false, day_mail_clinic_name(l.clinic) || ' ' || to_char(l.day, 'DD.MM.YYYY') || ': program dňa sa nepodarilo odoslať — ' || v_fail);
      end if;
    end if;
  end loop;

  -- b) čo je na rade: od nastaveného času najviac 4 hodiny, raz za deň
  for c in select * from day_mail_config where btrim(recipients) <> '' loop
    begin
      v_s := extract(hour from c.send_time)::int * 60 + extract(minute from c.send_time)::int;
      continue when v_min < v_s or v_min >= v_s + 240;
      insert into day_mail_log (clinic, day, sent_at, status) values (c.clinic, v_day, p_now, 'sending') on conflict (clinic, day) do nothing;
      continue when not found;
      v_to := day_mail_recipients(c.recipients);
      v_mail := day_mail_build(c.clinic, v_day, c.with_notes);
      if (v_mail ->> 'count')::int = 0 then
        update day_mail_log set status = 'empty', recipients = cardinality(v_to) where clinic = c.clinic and day = v_day;
        continue;
      end if;
      v_req := day_mail_post(v_to, v_mail ->> 'subject', v_mail ->> 'html');
      update day_mail_log set req = v_req, patients = (v_mail ->> 'count')::int, recipients = cardinality(v_to) where clinic = c.clinic and day = v_day;
      if v_req is not null then v_sent := v_sent + 1; end if;
    exception when others then
      begin perform health_event('trigger:day_mail', false, c.clinic || ': ' || left(sqlerrm, 300)); exception when others then null; end;
    end;
  end loop;

  delete from day_mail_log where day < v_day - 90;
  return v_sent;
end $$;

-- ------------------------------------------------------------
-- 4. správa (len superadmin)
-- ------------------------------------------------------------
create or replace function day_mail_get()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() <> 'superadmin' or not mfa_ok() then raise exception 'Denný program e-mailom nastavuje len superadmin.'; end if;
  return jsonb_build_object(
    'mailReady', app_secret('resend_api_key') not like 'SEM\_%',
    'alertTo', (select count(*) from settings where key in ('copy_email', 'notify_email') and btrim(value) like '%@%'),
    'clinics', (select jsonb_object_agg(k.clinic, jsonb_build_object(
        'recipients', coalesce(c.recipients, ''), 'time', to_char(coalesce(c.send_time, time '06:30'), 'HH24:MI'), 'withNotes', coalesce(c.with_notes, false),
        'updatedAt', c.updated_at, 'updatedBy', coalesce(c.updated_by, ''),
        'last', coalesce((select jsonb_agg(jsonb_build_object('day', l.day, 'sentAt', l.sent_at, 'patients', l.patients, 'recipients', l.recipients, 'status', l.status, 'error', l.error) order by l.day desc)
                          from (select * from day_mail_log x where x.clinic = k.clinic order by x.day desc limit 5) l), '[]'::jsonb)))
      from (values ('usg'), ('angio'), ('ct')) k(clinic) left join day_mail_config c on c.clinic = k.clinic));
end $$;

create or replace function day_mail_save(p_clinic text, p_recipients text, p_time text, p_with_notes boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_to text[]; v_new text; v_old text; v_time time; v_who text; v_alert text[]; v_alert_raw text;
begin
  if my_role() <> 'superadmin' or not mfa_ok() then raise exception 'Denný program e-mailom nastavuje len superadmin.'; end if;
  if coalesce(p_clinic, '') not in ('usg', 'angio', 'ct') then raise exception 'Neznáme pracovisko.'; end if;
  if coalesce(p_time, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Čas zadajte v tvare HH:MM (napr. 06:30).'; end if;
  v_time := p_time::time;
  v_to := day_mail_recipients(p_recipients);
  v_new := array_to_string(v_to, ', ');
  v_who := coalesce(nullif(staff_display_name(), ''), 'superadmin');
  select recipients into v_old from day_mail_config where clinic = p_clinic;
  insert into day_mail_config (clinic, recipients, send_time, with_notes, updated_at, updated_by)
  values (p_clinic, v_new, v_time, coalesce(p_with_notes, false), now(), v_who)
  on conflict (clinic) do update set recipients = excluded.recipients, send_time = excluded.send_time, with_notes = excluded.with_notes,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;

  if v_new is distinct from coalesce(v_old, '') then
    insert into audit_log (user_id, order_id, action, detail)
    values (auth.uid(), 'day_mail:' || p_clinic, 'day-mail-recipients', 'príjemcovia denného programu: ' || cardinality(v_to) || ' adries');
    -- poistka: zmenu príjemcov oznámiť na chránené adresy pracoviska
    begin
      select string_agg(value, ',') into v_alert_raw from settings where key in ('copy_email', 'notify_email');
      select array_agg(distinct a) into v_alert from (select lower(btrim(x)) as a from unnest(string_to_array(coalesce(v_alert_raw, ''), ',')) x) s where a like '%@%';
      perform day_mail_post(v_alert, 'Zmena príjemcov denného programu — ' || day_mail_clinic_name(p_clinic),
        '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#0f172a">'
        || '<h2 style="color:#003d7c">Zmena príjemcov denného programu</h2>'
        || '<p>Pre pracovisko <b>' || html_escape(day_mail_clinic_name(p_clinic)) || '</b> boli zmenené adresy, na ktoré každé ráno odchádza zoznam objednaných pacientov.</p>'
        || '<p>Noví príjemcovia: <b>' || case when v_new = '' then '— žiadni (odosielanie vypnuté) —' else html_escape(v_new) end || '</b><br>'
        || 'Zmenil(a): ' || html_escape(v_who) || '</p>'
        || '<p style="font-size:13px;color:#64748b">Ak ste to neboli vy, okamžite zmeňte heslo do správy a adresy opravte (správa → Nastavenia → Denný program e-mailom).</p></div>');
    exception when others then null;
    end;
  end if;
  return day_mail_get();
end $$;

-- skúšobné odoslanie dnešného programu na nastavené adresy (ranné odoslanie tým nie je dotknuté)
create or replace function day_mail_test(p_clinic text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare c day_mail_config%rowtype; v_to text[]; v_mail jsonb; v_req bigint;
begin
  if my_role() <> 'superadmin' or not mfa_ok() then raise exception 'Denný program e-mailom nastavuje len superadmin.'; end if;
  select * into c from day_mail_config where clinic = coalesce(p_clinic, '');
  if not found or btrim(c.recipients) = '' then raise exception 'Najprv uložte aspoň jednu adresu príjemcu.'; end if;
  perform check_rate_limit('day-mail-test:' || c.clinic, 5);
  v_to := day_mail_recipients(c.recipients);
  v_mail := day_mail_build(c.clinic, (now() at time zone 'Europe/Bratislava')::date, c.with_notes, true);
  v_req := day_mail_post(v_to, v_mail ->> 'subject', v_mail ->> 'html');
  if v_req is null then raise exception 'E-mailová služba nie je nastavená — skúšobný e-mail sa nedá odoslať.'; end if;
  return jsonb_build_object('ok', true, 'recipients', cardinality(v_to), 'patients', (v_mail ->> 'count')::int);
end $$;

revoke all on function day_mail_recipients(text) from public, anon, authenticated;
revoke all on function day_mail_clinic_name(text) from public, anon, authenticated;
revoke all on function day_mail_rows(text, date) from public, anon, authenticated;
revoke all on function day_mail_build(text, date, boolean, boolean) from public, anon, authenticated;
revoke all on function day_mail_post(text[], text, text) from public, anon, authenticated;
revoke all on function day_mail_tick(timestamptz) from public, anon, authenticated;
revoke all on function day_mail_get() from public, anon, authenticated;
revoke all on function day_mail_save(text, text, text, boolean) from public, anon, authenticated;
revoke all on function day_mail_test(text) from public, anon, authenticated;
grant execute on function day_mail_get() to authenticated;
grant execute on function day_mail_save(text, text, text, boolean) to authenticated;
grant execute on function day_mail_test(text) to authenticated;

do $$ begin perform cron.unschedule('denny-program'); exception when others then null; end $$;
select cron.schedule('denny-program', '*/5 * * * *', $$select day_mail_tick()$$);

notify pgrst, 'reload schema';

-- ------------------------------------------------------------
-- kontrola
-- ------------------------------------------------------------
do $$
begin
  if has_table_privilege('anon', 'day_mail_config', 'select') or has_table_privilege('authenticated', 'day_mail_config', 'select')
     or has_table_privilege('anon', 'day_mail_log', 'select') or has_table_privilege('authenticated', 'day_mail_log', 'select') then
    raise exception 'DENNY-PROGRAM-001: tabuľky sú čitateľné zvonka.';
  end if;
  if has_function_privilege('anon', 'day_mail_get()', 'execute') or has_function_privilege('anon', 'day_mail_save(text,text,text,boolean)', 'execute')
     or has_function_privilege('anon', 'day_mail_test(text)', 'execute') or has_function_privilege('anon', 'day_mail_tick(timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'day_mail_tick(timestamptz)', 'execute') or has_function_privilege('authenticated', 'day_mail_build(text,date,boolean,boolean)', 'execute')
     or has_function_privilege('authenticated', 'day_mail_rows(text,date)', 'execute') or has_function_privilege('authenticated', 'day_mail_post(text[],text,text)', 'execute') then
    raise exception 'DENNY-PROGRAM-001: servisné funkcie sú dostupné zvonka.';
  end if;
  if not exists (select 1 from cron.job where jobname = 'denny-program') then
    raise exception 'DENNY-PROGRAM-001: pravidelná úloha sa nezaregistrovala.';
  end if;
end $$;

select 'DENNY-PROGRAM-001 OK' as vysledok,
  (select count(*) from day_mail_config where btrim(recipients) <> '') as pracovisk_so_zapnutym_odosielanim,
  (select schedule from cron.job where jobname = 'denny-program') as uloha;
