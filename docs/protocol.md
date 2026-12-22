# Contrat entre la Mini App et l’application Homey

Ce document décrit le contrat entre ce dépôt (`domotique-bot-miniapp`) et l’application Homey **Domotique Bot** (`fr.tools.telegram`, dépôt privé `pierre-homey/fr.tools.telegram`). Toute modification d’un côté doit être répercutée de l’autre.

## Préfixe HTTP

La Mini App appelle son propre serveur sur :

```
/api/app/fr.tools.telegram/<route>
```

Le préfixe est défini dans `miniapp-server.py` (`API_PREFIX`) et dans `miniapp/app.js` (`API_BASE`). Il correspond à l’identifiant de l’application Homey.

## Routes relayées

Seules les routes déclarées `public: true` dans `.homeycompose/app.json` de l’application Homey sont joignables à travers le relais. Les routes utilisées par la Mini App sont :

| Méthode | Route | Corps | Réponse |
|---|---|---|---|
| `POST` | `/state` | `{ initData }` | `{ categories, actions, readings, schedules, timezone }` |
| `POST` | `/run` | `{ initData, actionId }` | `{ ok: true, result?, refreshReadingId?, refreshReadingDelayMs? }` |
| `POST` | `/schedules/create` | `{ initData, actionId, kind, time, date? }` | programmation créée |
| `POST` | `/schedules/:id/delete` | `{ initData }` | `{}` |
| `POST` | `/readings/read` | `{ initData, readingId }` | `{ value, type, unit }` |

Toutes les requêtes de la Mini App transmettent `Telegram.WebApp.initData` dans le corps JSON. Homey vérifie la signature avec le token du bot et l’appartenance de la discussion avant de traiter la requête. La Mini App fonctionne uniquement dans une discussion privée associée : depuis un groupe, Homey renvoie `403` avec `{ "error": "telegram_private_only" }`.

Les routes publiques `/actions` et `/schedules` existent côté Homey mais ne sont pas appelées par la Mini App actuelle.

### Réponse au lancement d’une action

Chaque action du catalogue porte un booléen `awaitReply` (exposé par `/state`).

- `awaitReply` absent ou `false` : `/run` répond immédiatement `{ "ok": true }`.
- `awaitReply` à `true` : Homey déclenche le flow puis attend qu’une carte d’action « Répondre à l’action » (`respond_action`) fournisse un résultat via le `requestId` placé dans l’état du flow. `/run` répond `{ "ok": true, "result": "done" | "error" | "acknowledged" }`.
- Sans réponse dans les 8 secondes (flow sans carte de réponse, action libellée `done`, `error` ou `acknowledged`), Homey répond `{ "ok": true, "result": "acknowledged" }`.
- Le délai de 8 secondes reste sous le délai de requête WebSocket de 20 secondes.

#### Lecture liée

Une action qui attend une réponse (`awaitReply` à `true`) peut être liée à une lecture de sa catégorie (configuré dans Homey). Homey est la seule source du lien : lors de `/run`, il ajoute `refreshReadingId` à la réponse pour demander à la Mini App de rafraîchir cette lecture. La Mini App ne lit pas le lien depuis l’état ; elle exécute uniquement la demande de Homey. Le champ n’est présent que si l’action attend une réponse (`result` dans la réponse de `/run`).

Homey peut aussi fournir `refreshReadingDelayMs` (délai maximum configuré dans Homey, 0 à 120 secondes). La Mini App affiche un chargement sur la lecture et la relit toutes les 2 secondes (ou selon ce délai s’il est inférieur à 2 secondes) jusqu’à ce que la valeur change, sans dépasser ce délai maximum. Si la valeur n’a pas changé à l’échéance, elle affiche la dernière valeur relue.

## WebSocket

Homey ouvre une connexion sortante vers `${adresse}/ws` (`wss://` si l’adresse est en `https://`). Aucune redirection de port ni exposition publique de Homey n’est nécessaire.

### Enregistrement

1. Homey envoie `{ "type": "register", "cloudId": "<id>", "secret": "<secret>" }`.
2. Le serveur compare le secret en temps constant. En cas d’échec, il ferme avec le code `4001` (`secret_rejected`).
3. Si le premier message n’est pas un `register` valide, le serveur ferme avec `4002` (`register_expected`).
4. Sans message dans les 10 secondes, le serveur ferme avec `4008` (`register_timeout`).
5. En cas de succès, le serveur répond `{ "type": "registered" }`.

Une nouvelle connexion remplace la précédente : l’ancienne est fermée avec le code `4000` (`replaced`). Un serveur n’héberge qu’un seul Homey à la fois.

### Requêtes et réponses

Le serveur envoie une requête :

```json
{ "type": "request", "id": "1", "method": "POST", "path": "/state", "body": { "initData": "..." } }
```

Homey répond :

```json
{ "type": "response", "id": "1", "status": 200, "body": { ... } }
```

- `id` est un identifiant de requête propre à la connexion.
- `status` est le code HTTP renvoyé tel quel par le serveur à la Mini App.
- Une route inconnue ou non publique renvoie `404` avec `{ "error": "not_found" }`.
- Une erreur applicative renvoie `{ "error": "<code>" }` avec le code HTTP associé (400, 401, 403, 502, 504).

### Ping

Le serveur envoie `{ "type": "ping" }` toutes les 30 secondes ; Homey répond `{ "type": "pong" }`.

### Délais et indisponibilité

- Requête sans réponse dans les 20 secondes : le serveur répond `504` avec `{ "error": "homey_timeout" }`.
- Homey non connecté : le serveur répond `503` avec `{ "error": "homey_offline" }`.
- Corps JSON invalide : `400` avec `{ "error": "invalid_json" }`.

## Secret partagé

- Format accepté par Homey : `^[A-Za-z0-9_-]{32,128}$`.
- Généré par le serveur avec `secrets.token_urlsafe(32)` (43 caractères) ou par Homey avec 32 octets aléatoires encodés en base64url.
- Stocké côté serveur dans le fichier `secret` (droits `600`) ou fourni par `MINIAPP_SECRET`.
- Stocké côté Homey dans `homey.settings` sous la clé `miniapp_link`.
- Jamais journalisé ni exposé dans `/status`.

## Endpoints propres au serveur

| Méthode | Route | Rôle |
|---|---|---|
| `GET` | `/ws` | WebSocket ouvert par Homey |
| `GET` | `/status` | `{ "connected": bool, "pending": int }` |
| `*` | `/api/app/fr.tools.telegram/*` | Relais vers Homey |
| `GET` | `/*` | Fichiers statiques de `miniapp/` |

`/status` n’expose jamais l’identifiant cloud de Homey.

## Fichiers statiques

Le serveur sert `miniapp/` et refuse :

- toute sortie du dossier racine (`..`) ;
- les fichiers `secret`, `miniapp.env`, `miniapp-server.py` ;
- les suffixes `.py`, `.env`, `.log`, `.service`, `.conf` ;
- les dossiers `venv`, `.venv`, `__pycache__`.
