-- Audit 2026-12, lot 3 : les crons authentifient les Edge Functions avec un secret dedie (en-tete
-- x-cron-secret) au lieu de la seule cle anon, qui est publique.
--
-- Ordre a respecter (aucune interruption : les anciennes fonctions ignorent le nouvel en-tete) :
--   1. definir le secret des fonctions : npx supabase secrets set CRON_SECRET=<valeur>
--   2. remplacer REMPLACE_PAR_LE_SECRET ci-dessous par la MEME valeur, puis lancer ce script
--   3. redeployer les deux fonctions
-- La valeur reelle ne doit jamais etre commitee : ne pas enregistrer ce fichier avec elle.

do $$
declare
    new_value text := 'REMPLACE_PAR_LE_SECRET';
    existing_id uuid;
begin
    if new_value like 'REMPLACE%' or length(new_value) < 32 then
        raise exception 'Remplacer REMPLACE_PAR_LE_SECRET par le secret (32 caracteres minimum)';
    end if;

    select id into existing_id from vault.secrets where name = 'cron_secret';
    if existing_id is null then
        perform vault.create_secret(new_value, 'cron_secret');
    else
        perform vault.update_secret(existing_id, new_value);
    end if;
end $$;

select cron.schedule(
    'purge-price-history-daily',
    '17 3 * * *',
    $$
    select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'purge_price_history_url'),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'purge_price_history_anon_key'),
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
        )
    );
    $$
);

select cron.schedule(
    'refresh-market-prices-daily',
    '42 4 * * *',
    $$
    select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'refresh_market_prices_url'),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'refresh_market_prices_anon_key'),
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
        )
    );
    $$
);
