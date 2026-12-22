# Fiches

Fiches virtuali per giochi di carte: ognuno punta dal suo telefono, l'app tiene il conto. Non muove denaro.

- Fino a 60 giocatori per tavolo, che entrano con link, QR o codice, senza account.
- Puntate, "vedo", passo, invito, piatto (anche diviso o a parti), pagamenti diretti tra giocatori.
- Il **cassiere** (chi apre il tavolo) assegna i piatti, fa le ricariche, annulla gli errori e può passare la cassa.
- **Giocate** divide la partita giocata per giocata (chi ha messo quanto, chi ha vinto) e tiene il totale; restano le ultime 200.
- **Conti** mostra vincite, perdite e chi deve quanto a chi.

## Provarla

Serve Node 20 o più recente, nessuna libreria da installare.

    npm start      # http://localhost:3000
    npm test

I telefoni sulla stessa rete Wi-Fi aprono `http://<IP del computer>:3000`.

## Metterla online

`render.yaml` è pronto per Render: carica la cartella su GitHub, poi in Render scegli New > Blueprint e seleziona il repository.
Usa **una sola istanza**: i tavoli stanno nella memoria del server, con una copia in `data/`.

Se l'host cancella i file a ogni riavvio, il telefono del cassiere conserva una copia del tavolo e lo ripristina quando riapre l'app
(si perde solo la possibilità di annullare le mosse precedenti). I tavoli fermi da 72 ore vengono eliminati.

## Sul telefono

iPhone: Safari > Condividi > Aggiungi alla schermata Home. Android: Chrome > menu > Aggiungi a schermata Home.
Fallo **prima** di sederti al tavolo: su iPhone l'icona e Safari non condividono il posto.
Se succede, il cassiere tocca il nome del giocatore e gli manda il "Link di rientro".

`public/qrcode.js` è qrcode-generator 1.4.4 di Kazuhiko Arase, licenza MIT.
