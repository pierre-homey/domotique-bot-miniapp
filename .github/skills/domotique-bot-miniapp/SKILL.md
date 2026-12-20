---
name: domotique-bot-miniapp
description: Développer et diagnostiquer le serveur et la Mini App Telegram domotique-bot-miniapp liés à l’application Homey fr.tools.telegram (relais WebSocket, routes publiques, authentification, fichiers statiques). Utiliser uniquement pour ce dépôt ; pas pour une autre application Homey.
---

# Domotique Bot Mini App

Travailler dans le dépôt courant de `domotique-bot-miniapp`.

Lire d’abord le skill commun `homey-dev` pour les règles transverses Homey SDK v3, puis [AGENTS.md](../../../AGENTS.md) pour l’architecture, les invariants et les conventions. Le contrat entre les deux dépôts est décrit dans [docs/protocol.md](../../../docs/protocol.md).

## Procédures propres à l’application

- Modifier le serveur ou le relais : éditer `miniapp-server.py` et couvrir les cas dans `tests/test_server.py` (`python -m unittest discover -s tests -v`).
- Modifier le protocole WebSocket, le préfixe ou le format du secret : mettre à jour `docs/protocol.md` et répercuter le changement dans `fr.tools.telegram`.
- Modifier la Mini App : éditer `miniapp/` et vérifier que les fichiers statiques restent servis sans exposer les fichiers privés.
- Ne jamais journaliser ni exposer le secret partagé ou l’identifiant cloud de Homey.
