import { useCallback, useEffect, useState } from 'react';

// Ce que des personnes ont envoyé sur une pièce. Le serveur choisit ce que chacun voit : les contributions acceptées,
// et les siennes. La page affiche, elle ne décide de rien.
export interface Contribution {
  id: string;
  le: string;
  nom: string;
  mesure: number | null;
  texte: string;
  etat: 'attente' | 'acceptee' | 'refusee';
  /** Écrite sur une version de la pièce qui n'est plus celle de l'étagère. */
  ancienne: boolean;
  fichier: { genre: string; octets: number } | null;
  mienne: boolean;
  mot?: string;
}
interface Liste { peut: boolean; contributions: Contribution[] }
export interface Envoi { texte: string; mesure: number | null; fichier: File | null }

const BASE = `${import.meta.env.BASE_URL}contributions/`;
export const FICHIER_MAX = 5_000_000;
export const TEXTE_MAX = 2000;
export const GENRES: Record<string, string> = {
  musicxml: 'MusicXML', mxl: 'MusicXML', mscz: 'MuseScore', gmusic: '.gmusic', abc: 'ABC', midi: 'MIDI', pdf: 'PDF',
};

const RAISONS: Record<string, string> = {
  connexion: 'Votre connexion a pris fin. Reconnectez-vous : votre texte est gardé ici.',
  comptes: 'Les comptes ne répondent pas. Réessayez dans un moment.',
  acces: "Votre compte n'a plus accès à cette pièce.",
  texte: 'Écrivez un mot sur ce que vous avez remarqué ou changé.',
  long: `Votre texte dépasse ${TEXTE_MAX} caractères.`,
  mesure: 'Le numéro de mesure doit être un nombre à partir de 1.',
  genre: 'Ce type de fichier ne passe pas. Envoyez un fichier MuseScore, MusicXML, ABC, MIDI, PDF ou .gmusic.',
  contenu: "Ce fichier ne s'ouvre pas comme son nom le dit. Exportez-le de nouveau, puis réessayez.",
  vide: 'Ce fichier est vide.',
  lourd: 'Ce fichier dépasse 5 Mo.',
  attente: 'Vous avez déjà dix contributions en attente. Gérico doit les lire avant la suivante.',
  plein: "L'étagère ne peut plus rien recevoir pour le moment. Réessayez demain.",
};

export class Refus extends Error {
  constructor(public raison: string) { super(RAISONS[raison] ?? "L'envoi n'a pas abouti. Votre texte est gardé ici : réessayez."); }
}

const lireListe = async (r: Response): Promise<Liste> => {
  const corps = await r.json();
  if (corps.format !== 'gmusic-contributions/1') throw new Error('Cette page ne connaît pas ce format.');
  return corps;
};

const enBase64 = (fichier: File) => new Promise<string>((oui, non) => {
  const lecteur = new FileReader();
  lecteur.onload = () => oui(String(lecteur.result).split(',')[1] ?? '');
  lecteur.onerror = () => non(new Refus('contenu'));
  lecteur.readAsDataURL(fichier);
});

const poster = async (adresse: string, corps: unknown) => {
  const r = await fetch(BASE + adresse, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
    .catch(() => { throw new Refus('reseau'); });
  if (!r.ok) throw new Refus(r.status === 413 ? 'lourd' : (await r.json().catch(() => ({}))).erreur ?? 'reseau');
  return r;
};

export const adresseFichier = (c: Contribution) => `${BASE}${c.id}/fichier`;

/** Les contributions d'une pièce ouverte. `liste` reste absente quand le service ne répond pas : la partition n'en dépend pas. */
export const useContributions = (slug: string) => {
  const [liste, setListe] = useState<Liste>();
  const relire = useCallback(async () => {
    const r = await fetch(`${BASE}piece/${slug}`, { cache: 'no-store' });
    if (r.ok) setListe(await lireListe(r));
  }, [slug]);
  useEffect(() => {
    const revenir = () => { if (document.visibilityState === 'visible') relire().catch(() => {}); };
    revenir();
    // Une décision de Gérico se voit en revenant sur la page.
    document.addEventListener('visibilitychange', revenir);
    return () => document.removeEventListener('visibilitychange', revenir);
  }, [relire]);
  const envoyer = async ({ texte, mesure, fichier }: Envoi) => {
    if (fichier && fichier.size > FICHIER_MAX) throw new Refus('lourd');
    const joint = fichier && { nom: fichier.name, contenu: await enBase64(fichier) };
    setListe(await lireListe(await poster(`piece/${slug}`, { texte, mesure, fichier: joint })));
  };
  const retirer = async (id: string) => {
    await poster(`${id}/retirer`, {});
    setListe((l) => l && { ...l, contributions: l.contributions.filter((c) => c.id !== id) });
  };
  return { liste, envoyer, retirer };
};
