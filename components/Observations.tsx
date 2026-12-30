import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { adresseFichier, GENRES, TEXTE_MAX, useContributions, type Contribution, type Envoi } from '../utils/contributions';
import { useEtagere, versConnexion } from '../utils/etagere';
import { enPoids } from '../utils/gmusic';

const enJour = (iso: string) => new Date(iso).toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
const ETATS = { attente: "Elle n'est visible que pour vous : Gérico doit encore la lire.", refusee: "Gérico ne l'a pas retenue. Elle n'est visible que pour vous.", acceptee: '' };

const Une: React.FC<{ c: Contribution; retirer: (id: string) => Promise<void> }> = ({ c, retirer }) => {
  const [sur, setSur] = useState(false);
  const [erreur, setErreur] = useState<string>();
  return (
    <li className={c.etat === 'acceptee' ? undefined : 'a-part'}>
      <p className="obs-qui"><strong>{c.nom}</strong> {c.mesure && <span>mesure {c.mesure}</span>} <span>{enJour(c.le)}</span></p>
      <p className="obs-texte">{c.texte}</p>
      {c.fichier && <p><a href={adresseFichier(c)} download>Sa version, en {GENRES[c.fichier.genre]}</a> <span className="poids">{enPoids(c.fichier.octets)}</span></p>}
      {c.ancienne && <p className="note">Écrite avant la version affichée ici.</p>}
      {c.mienne && (
        <>
          {ETATS[c.etat] && <p className="note">{ETATS[c.etat]}</p>}
          {c.mot && <p className="note">Mot de Gérico : {c.mot}</p>}
          {sur
            ? <p className="note">La retirer pour de bon ? <button type="button" className="lien" onClick={() => retirer(c.id).catch((e: Error) => setErreur(e.message))}>Oui, la retirer</button> <button type="button" className="lien" onClick={() => setSur(false)}>La garder</button></p>
            : <button type="button" className="lien" onClick={() => setSur(true)}>Retirer</button>}
          {erreur && <p className="erreur" role="alert">{erreur}</p>}
        </>
      )}
    </li>
  );
};

/** Le texte en cours survit à une reconnexion et à un rechargement, sur cet appareil et dans cet onglet. */
const brouillon = (slug: string) => ({
  lire: () => sessionStorage.getItem(`observation:${slug}`) ?? '',
  garder: (t: string) => (t ? sessionStorage.setItem(`observation:${slug}`, t) : sessionStorage.removeItem(`observation:${slug}`)),
});

const Formulaire: React.FC<{ slug: string; nom: string; envoyer: (e: Envoi) => Promise<void> }> = ({ slug, nom, envoyer }) => {
  const [texte, setTexte] = useState(() => brouillon(slug).lire());
  const [mesure, setMesure] = useState('');
  const [fichier, setFichier] = useState<File | null>(null);
  const [etat, setEtat] = useState<{ occupe?: boolean; erreur?: string; parti?: boolean }>({});
  const choix = useRef<HTMLInputElement>(null);
  useEffect(() => { brouillon(slug).garder(texte); }, [slug, texte]);

  const partir = async (e: React.FormEvent) => {
    e.preventDefault();
    if (etat.occupe) return;
    setEtat({ occupe: true });
    try {
      await envoyer({ texte, mesure: mesure ? Number(mesure) : null, fichier });
      setTexte(''); setMesure(''); setFichier(null);
      if (choix.current) choix.current.value = '';
      setEtat({ parti: true });
    } catch (x) {
      setEtat({ erreur: (x as Error).message });
    }
  };

  return (
    <form className="ecrire" onSubmit={partir}>
      <label htmlFor="obs-texte">Votre observation</label>
      <textarea id="obs-texte" rows={4} maxLength={TEXTE_MAX} required value={texte} onChange={(e) => { setTexte(e.target.value); setEtat({}); }} />
      <div className="deux">
        <div>
          <label htmlFor="obs-mesure">Mesure, s'il y a lieu</label>
          <input id="obs-mesure" type="number" inputMode="numeric" min={1} max={9999} value={mesure} onChange={(e) => setMesure(e.target.value)} />
        </div>
        <div>
          <label htmlFor="obs-fichier">Votre version de la partition, s'il y a lieu</label>
          <input id="obs-fichier" ref={choix} type="file" aria-describedby="obs-aide" onChange={(e) => setFichier(e.target.files?.[0] ?? null)} />
          <p id="obs-aide" className="note">MuseScore, MusicXML, ABC, MIDI, PDF ou .gmusic, 5 Mo au plus.</p>
        </div>
      </div>
      {etat.erreur && <p className="erreur" role="alert">{etat.erreur}</p>}
      <button type="submit" className="jouer" disabled={etat.occupe}>{etat.occupe ? 'Envoi…' : 'Envoyer'}</button>
      <p className="note" role="status">{etat.parti
        ? "C'est envoyé. Gérico la lira avant qu'elle paraisse."
        : `Gérico lit chaque observation avant qu'elle paraisse ici, avec votre nom : ${nom}.`}</p>
    </form>
  );
};

/** Ce que d'autres ont remarqué sur la pièce, et de quoi répondre. Rien ne s'affiche quand le service est absent. */
const Observations: React.FC<{ slug: string }> = ({ slug }) => {
  const { etagere } = useEtagere();
  const { pathname } = useLocation();
  const { liste, envoyer, retirer } = useContributions(slug);
  if (!liste) return null;
  return (
    <section className="observations">
      <h2>Observations</h2>
      {liste.contributions.length === 0
        ? <p className="chapeau">Une note qui sonne étrange, un doigté, une idée ? Aucune observation n'est encore écrite sur cette pièce.</p>
        : <ul>{liste.contributions.map((c) => <Une key={c.id} c={c} retirer={retirer} />)}</ul>}
      {liste.peut
        ? <Formulaire key={slug} slug={slug} nom={etagere?.personne?.nom ?? ''} envoyer={envoyer} />
        : <p className="ecrire">{etagere?.comptes === 'absents'
            ? 'Les comptes ne répondent pas. Vous pourrez écrire une observation dans un moment.'
            : <><a href={versConnexion(pathname)}>Connectez-vous</a> pour écrire une observation ou envoyer votre version de la partition.</>}</p>}
    </section>
  );
};

export default Observations;
