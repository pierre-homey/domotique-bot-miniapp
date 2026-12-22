# AGENTS.md

Contexte pour les assistants IA travaillant sur ce dépôt. Le comportement fonctionnel détaillé est décrit dans [README.md](./README.md) ; ce fichier couvre l’architecture, les invariants et les conventions.

## Vue d’ensemble

Serveur Python auto-hébergé pour l’application Homey **Domotique Bot** (`fr.tools.telegram`, dépôt privé `pierre-homey/fr.tools.telegram`). Il sert la Mini App Telegram statique et relaie ses appels API vers Homey à travers une connexion WebSocket ouverte par Homey lui-même.

Le contrat entre les deux dépôts est décrit dans [docs/protocol.md](./docs/protocol.md). Toute modification du préfixe, des routes, du protocole WebSocket ou du format du secret doit être répercutée dans les deux dépôts.

## Structure

- [miniapp-server.py](./miniapp-server.py) — serveur aiohttp : WebSocket `/ws`, relais `/api/app/fr.tools.telegram/*`, `/status`, fichiers statiques.
- [miniapp/](./miniapp) — fichiers servis au navigateur (`index.html`, `app.js`, `style.css`, `avatar.svg`).
- [deploy/](./deploy) — service systemd et configuration Nginx de référence pour `alfred.verron.fr` ; voir [deploy/README.md](./deploy/README.md).
- [docs/protocol.md](./docs/protocol.md) — contrat avec l’application Homey.
- [tests/](./tests) — tests `unittest` (stdlib) avec `aiohttp.test_utils`.
- [requirements.txt](./requirements.txt) — dépendance `aiohttp`.

## Invariants à préserver

- **Préfixe unique** : `/api/app/fr.tools.telegram`, défini dans `API_PREFIX` et `API_BASE`.
- **Routes publiques uniquement** : le relais ne peut appeler que les routes déclarées `public: true` dans l’application Homey ; Homey renvoie `404 not_found` sinon.
- **Authentification** : le secret partagé est comparé en temps constant (`secrets.compare_digest`). Le secret n’est jamais journalisé ni exposé par `/status`.
- **Identifiant cloud** : `/status` n’expose jamais l’identifiant cloud de Homey.
- **Une seule connexion Homey** : la connexion la plus récente remplace la précédente (fermeture `4000 replaced`).
- **Codes de fermeture** : `4001 secret_rejected`, `4002 register_expected`, `4008 register_timeout`, `4000 replaced`.
- **Délais** : enregistrement 10 s, requête 20 s, ping 30 s.
- **Fichiers statiques** : refuser toute sortie de `ROOT`, les fichiers privés (`secret`, `miniapp.env`, `miniapp-server.py`), les suffixes `.py`, `.env`, `.log`, `.service`, `.conf` et les dossiers `venv`, `.venv`, `__pycache__`.
- **Aucun secret dans le dépôt** : `secret`, `miniapp.env`, `venv/` et `*.log` sont ignorés par Git.

## Conventions

- Python 3.10 ou plus récent, `from __future__ import annotations`, dépendance unique `aiohttp`.
- Tests : `python -m unittest discover -s tests -v` (stdlib `unittest`, pas de dépendance de test supplémentaire).
- Les tests définissent `MINIAPP_SECRET` avant d’importer `miniapp-server.py` pour éviter la création d’un fichier `secret`.
- Les fichiers de `deploy/` sont la configuration de référence de `alfred.verron.fr` ; les exemples génériques restent dans le README.

## Pièges connus

- `miniapp-server.py` lit `MINIAPP_SECRET`, `MINIAPP_ROOT`, `MINIAPP_BIND` et `MINIAPP_PORT` à l’import : modifier l’environnement après import n’a pas d’effet.
- Le nom du module contient un tiret : l’importer via `importlib.util.spec_from_file_location`.
- `ROOT` est résolu à l’import ; les tests de fichiers statiques doivent remplacer `server.ROOT` temporairement.
- Le relais est un singleton `RELAY` ; les tests doivent le réinitialiser entre les cas.
- Accès à la VM Mini App de référence : le frontal `outscale@osc.verron.fr` (10.0.254.4) relaie vers la VM `outscale@10.0.1.4` (non joignable directement depuis le Mac). Utiliser un ProxyJump en propageant la clé : `ssh -i ~/.ssh/id_ed25519_homey_servers -J outscale@osc.verron.fr outscale@10.0.1.4` (`-A` fonctionne aussi si l’agent est chargé ; `-i` désigne la clé privée). Le service vit dans `/opt/alfred-miniapp` (`miniapp.env` contient `MINIAPP_SECRET`).
