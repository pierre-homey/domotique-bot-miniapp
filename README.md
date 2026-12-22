# Domotique Bot — serveur Mini App

Serveur à héberger soi-même pour l’application Homey **Domotique Bot** (`fr.tools.telegram`).

Il sert la Mini App Telegram et relaie ses appels vers votre Homey. Homey ouvre lui-même une connexion WebSocket sortante vers ce serveur : aucune redirection de port, aucun relais cloud et aucune exposition publique de Homey ne sont nécessaires.

## Ce que fait le serveur

- Sert les fichiers statiques de la Mini App (`miniapp/`).
- Accepte la connexion WebSocket de Homey sur `/ws`, authentifiée par un secret partagé.
- Relaie les requêtes HTTP de la Mini App (`/api/app/fr.tools.telegram/*`) vers Homey sur cette connexion.
- Expose `/status` (`{ "connected": true|false }`) pour vérifier que Homey est bien connecté.

Le dossier `deploy/` contient le service systemd (`alfred-miniapp.service`) et la configuration Nginx (`alfred.verron.fr.conf`) utilisés pour l’hébergement de référence sur la VM Mini App. Ils contiennent des valeurs propres à cet hébergement (`alfred.verron.fr`, `10.0.1.4`, `/opt/alfred-miniapp`) ; voir [deploy/README.md](./deploy/README.md). Les exemples génériques restent ci-dessous.

Le contrat entre ce serveur et l’application Homey (préfixe, routes, protocole WebSocket, secret) est décrit dans [docs/protocol.md](./docs/protocol.md).

## Prérequis

- Un serveur ou une VM accessible depuis Internet (VPS, Raspberry Pi, NAS…).
- Python 3.10 ou plus récent.
- Un nom de domaine avec HTTPS : Telegram exige une URL `https://` valide pour ouvrir une Mini App.
- L’application Homey **Domotique Bot** installée sur votre Homey Pro.

## Installation

### 1. Récupérer le serveur

```sh
git clone https://github.com/pierre-homey/domotique-bot-miniapp.git
cd domotique-bot-miniapp
```

### 2. Installer la dépendance

```sh
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
```

### 3. Démarrer le serveur

```sh
./venv/bin/python miniapp-server.py
```

Au premier démarrage, le serveur génère un secret, l’écrit dans le fichier `secret` (droits `600`) et l’affiche :

```
Mini App sur http://127.0.0.1:8787 (statique: /opt/domotique-bot-miniapp/miniapp)
Secret généré et enregistré dans /opt/domotique-bot-miniapp/secret
Secret partagé à recopier dans les réglages Homey : EXEMPLE_SECRET_GENERE_A_REMPLACER
```

Conservez ce secret : il faudra le recopier dans Homey.

### 4. Exposer le serveur en HTTPS

Le serveur écoute par défaut sur `127.0.0.1:8787`. Placez-le derrière un reverse proxy avec certificat (Nginx, Caddy, Traefik…).

Exemple Nginx — le bloc `/ws` est indispensable pour le WebSocket :

```nginx
server {
    listen 443 ssl;
    server_name domotique.example.fr;

    ssl_certificate /etc/letsencrypt/live/domotique.example.fr/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/domotique.example.fr/privkey.pem;

    location /ws {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Exemple Caddy (HTTPS automatique) :

```
domotique.example.fr {
    reverse_proxy 127.0.0.1:8787
}
```

Caddy gère le WebSocket sans configuration supplémentaire.

### 5. Lancer au démarrage (systemd)

```ini
# /etc/systemd/system/domotique-bot-miniapp.service
[Unit]
Description=Domotique Bot Mini App server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=domotique
WorkingDirectory=/opt/domotique-bot-miniapp
ExecStart=/opt/domotique-bot-miniapp/venv/bin/python /opt/domotique-bot-miniapp/miniapp-server.py
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now domotique-bot-miniapp
```

### 6. Configurer Homey

1. Ouvrez les réglages de l’application **Domotique Bot** dans Homey.
2. Section **Mini App** : saisissez l’adresse HTTPS de votre serveur (ex. `https://domotique.example.fr`).
3. Collez le secret affiché à l’étape 3 dans le champ **Secret partagé**.
4. Enregistrez : l’indicateur doit passer à **Connectée**.

Le bouton de menu Telegram et les liens `/app` utilisent ensuite cette adresse.

### 7. Configurer Telegram

1. Créez un bot avec [@BotFather](https://t.me/BotFather) et récupérez son token.
2. Dans les réglages Homey, section **Bot Telegram**, collez le token et enregistrez.
3. Envoyez `/start` en privé au bot, puis approuvez la discussion dans les réglages Homey.
4. Pour les groupes : envoyez `/join` et approuvez dans Homey ; les groupes associés reçoivent les messages envoyés par les flows, mais la Mini App s’ouvre uniquement en discussion privée (dans un groupe, `/app` renvoie vers la discussion privée du bot).

## Configuration

Toutes les options passent par des variables d’environnement :

| Variable | Défaut | Rôle |
|---|---|---|
| `MINIAPP_BIND` | `127.0.0.1` | Adresse d’écoute |
| `MINIAPP_PORT` | `8787` | Port d’écoute |
| `MINIAPP_ROOT` | `./miniapp` | Dossier des fichiers statiques |
| `MINIAPP_SECRET` | — | Secret partagé (prioritaire sur le fichier) |
| `MINIAPP_SECRET_FILE` | `./secret` | Fichier contenant le secret |

## Tests

```sh
python -m unittest discover -s tests -v
```

Les tests utilisent uniquement la bibliothèque standard (`unittest`) et `aiohttp`.

## Vérification

```sh
curl https://domotique.example.fr/status
# {"connected": true, "pending": 0}
```

Si `connected` vaut `false`, vérifiez que l’adresse et le secret saisis dans Homey correspondent à ceux du serveur, et que le bloc `/ws` du reverse proxy transmet bien les en-têtes `Upgrade`.

## Sécurité

- Le secret partagé authentifie Homey auprès du serveur. Ne le publiez pas.
- Le fichier `secret`, les fichiers `.py`, `.env`, `.log` et le dossier `venv/` ne sont jamais servis publiquement.
- L’identifiant cloud de Homey n’est jamais exposé par le serveur.
- Chaque requête de la Mini App transmet `Telegram.WebApp.initData`, vérifié côté Homey avec le token du bot.
- Un serveur ne peut héberger qu’un seul Homey à la fois : la connexion la plus récente remplace la précédente.

## Licence

GPL-3.0 — voir `LICENSE`.

## Crédits

- Icônes : [Tabler Icons](https://tabler.io/icons) (MIT), voir `miniapp/TABLER-LICENSE`.
