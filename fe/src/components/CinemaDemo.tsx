'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Chip, Button } from '../../lt-ui/index';

const reels = ['trail', 'cabin', 'aurora'] as const;
const times = ['09:00', '14:30', '20:00'];
const durations = ['0:38', '0:24', '0:47'];
const channels = ['TikTok', 'YouTube Shorts'];

export default function CinemaDemo() {
  const t = useTranslations('cinema');
  const [clip, setClip] = useState(0);
  const [channel, setChannel] = useState(0);
  const [slot, setSlot] = useState(0);
  const [plan, setPlan] = useState<Record<number, {clip:number; channel:number}>>({});
  const complete = Object.keys(plan).length === times.length;
  const [message,setMessage] = useState('');

  function schedule() {
    if (complete) {
      setPlan({});
      setChannel(0);
      setClip(0);
      setSlot(0);
      setMessage(t('cleared'));
      return;
    }
    const next = {...plan, [slot]: {clip, channel}};
    setPlan(next);
    setMessage(t('added', {name:t(reels[clip]), time:times[slot], channel:channels[channel]}));
    const free = times.findIndex((_, i) => !next[i]);
    if (free >= 0) {
      setSlot(free);
      setClip((clip + 1) % reels.length);
    }
  }

  return <section className="q-demo" aria-label={t('try')}>
    <div className="q-reels" role="group" aria-label={t('choose')}>
      {reels.map((id,i) => <button key={id} type="button" className="q-reel" aria-pressed={i===clip}
        onClick={() => setClip(i)} aria-label={t(id)}>
        <img src={`/cinema/${id}.webp`} alt="" width="600" height="750" fetchPriority={i===0?'high':'auto'} />
        <span className="q-stamp">{durations[i]}</span>
        <span className="q-reel-name">{t(id)}</span>
      </button>)}
    </div>
    <div className="q-demo-controls">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2>{t('try')}</h2>
        <select className="q-channel" value={channel} aria-label={t('channel')} onChange={e=>setChannel(Number(e.target.value))}>
          {channels.map((c,i)=><option key={c} value={i}>{c}</option>)}
        </select>
      </div>
      <div className="q-slots" role="group" aria-label={t('when')}>
        {times.map((time,i) => <Chip key={time} pressed={!plan[i] && slot===i}
          aria-label={plan[i]?t('remove',{time,name:t(reels[plan[i].clip]),channel:channels[plan[i].channel]}):time}
          onClick={() => {
            if(plan[i]) {
              const next = {...plan};
              delete next[i];
              setPlan(next);
              setMessage(t('removed',{time}));
            }
            setSlot(i);
          }}>
          {plan[i] && <img alt="" src={`/cinema/${reels[plan[i].clip]}.webp`} width="22" height="22" />}
          {time}{plan[i] && ' ×'}
        </Chip>)}
        <Button size="sm" onClick={schedule}>{complete?t('reset'):t('add')}</Button>
      </div>
      <p className="text-xs text-muted" role="status">{message || t('hint')}</p>
    </div>
  </section>;
}
