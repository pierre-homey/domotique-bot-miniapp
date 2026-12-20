# Déploiement de référence

Les fichiers de ce dossier sont la configuration réellement utilisée pour l’hébergement de référence sur la VM Mini App :

- `alfred-miniapp.service` — service systemd (`/opt/alfred-miniapp`, utilisateur `outscale`, écoute sur `10.0.1.4:8787`).
- `alfred.verron.fr.conf` — configuration Nginx pour `alfred.verron.fr` (TLS Let’s Encrypt, proxy `/ws` et `/` vers `10.0.1.4:8787`).

Ils contiennent des valeurs propres à cet hébergement (`alfred.verron.fr`, `10.0.1.4`, `/opt/alfred-miniapp`). Pour un autre déploiement, adapter ces valeurs ou utiliser les exemples génériques du [README](../README.md#4-exposer-le-serveur-en-https).

Le secret partagé n’est pas versionné : il est fourni par `MINIAPP_SECRET` ou par le fichier `secret` (droits `600`) dans le dossier de travail.
