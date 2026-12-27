import { useState } from 'react';
import { API } from '../../api';
import {
  PUBLIC_CONSENT_VERSION,
  formatMoney,
  partnerTypes,
} from './publicSiteContent';
import {
  missingConsentMessage,
  PRIVACY_VERSION,
  TERMS_VERSION,
} from '../legal-consent/consentVersions';
import { browserStorage, captureFirstTouchUtm } from './firstTouchUtm';
import { mergePublicLeadFiles, uploadPublicLeadFiles } from './publicLeadFiles';

const firstTouchUtm = () => {
  try {
    return captureFirstTouchUtm({
      search: typeof window === 'undefined' ? '' : window.location.search,
      storage: browserStorage('localStorage'),
    });
  } catch {
    return {};
  }
};

const submissionErrorMessage = (error) => {
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) {
    return 'Не удалось связаться с сервером заявок. Введённые данные остались в форме. Попробуйте отправить позже или свяжитесь с нами по телефону.';
  }
  return error.message || 'Не удалось отправить заявку';
};

export const usePublicSiteLeadForms = ({ result, selectedLeadProject, onLeadFilesChanged }) => {
  const [lead, setLead] = useState({ name: '', phone: '', comment: '' });
  const [leadConsent, setLeadConsent] = useState(false);
  const [leadPrivacy, setLeadPrivacy] = useState(false);
  const [leadTerms, setLeadTerms] = useState(false);
  const [leadWebsite, setLeadWebsite] = useState('');
  const [sent, setSent] = useState(false);
  const [leadSending, setLeadSending] = useState(false);
  const [leadError, setLeadError] = useState('');
  const [leadFiles, setLeadFiles] = useState([]);
  const [leadFileError, setLeadFileError] = useState('');
  const [partnerLead, setPartnerLead] = useState({
    type: 'supplier',
    name: '',
    phone: '',
    email: '',
    inn: '',
    region: '',
    specialization: '',
    comment: '',
  });
  const [partnerConsent, setPartnerConsent] = useState(false);
  const [partnerPrivacy, setPartnerPrivacy] = useState(false);
  const [partnerTerms, setPartnerTerms] = useState(false);
  const [partnerWebsite, setPartnerWebsite] = useState('');
  const [partnerSending, setPartnerSending] = useState(false);
  const [partnerSent, setPartnerSent] = useState(false);
  const [partnerError, setPartnerError] = useState('');
  const [storedUtm] = useState(firstTouchUtm);
  const utmForSubmit = () => {
    const current = firstTouchUtm();
    return Object.keys(current).length ? current : storedUtm;
  };

  const chooseLeadFiles = (fileList) => {
    setLeadFileError('');
    try {
      const files = mergePublicLeadFiles(leadFiles, fileList);
      setLeadFiles(files);
      onLeadFilesChanged?.(files.length);
    } catch (error) {
      setLeadFileError(error.message || 'Не удалось выбрать файлы');
    }
  };

  const removeLeadFile = (index) => {
    setLeadFileError('');
    const nextFiles = leadFiles.filter((_, fileIndex) => fileIndex !== index);
    setLeadFiles(nextFiles);
    onLeadFilesChanged?.(nextFiles.length);
  };

  const submitLead = async (event) => {
    event.preventDefault();
    if (leadSending) return;
    setLeadError('');
    const leadConsentError = missingConsentMessage({
      consent: leadConsent,
      privacy: leadPrivacy,
      terms: leadTerms,
    });
    if (leadConsentError) {
      setLeadError(leadConsentError);
      return;
    }
    setLeadSending(true);
    try {
      const attachmentTokens = leadFiles.length
        ? await uploadPublicLeadFiles(leadFiles, API)
        : [];
      const response = await fetch(API + '/site/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...lead,
          source: 'Сайт',
          budget: result.max || result.min || 0,
          page: 'public-site',
          legalSource: typeof window !== 'undefined' ? window.location.href : 'public-site',
          referrer: typeof document !== 'undefined' ? document.referrer : '',
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
          submittedAt: new Date().toISOString(),
          utm: utmForSubmit(),
          consentAccepted: leadConsent,
          consentVersion: PUBLIC_CONSENT_VERSION,
          privacyAccepted: leadPrivacy,
          privacyVersion: PRIVACY_VERSION,
          termsAccepted: leadTerms,
          termsVersion: TERMS_VERSION,
          website: leadWebsite,
          calculation: {
            typeLabel: result.typeLabel,
            summary: result.summary,
            rangeText: result.min==null ? 'Стоимость по запросу' : result.min===result.max ? result.min.toLocaleString('ru-RU')+' ₽' : `${formatMoney(result.min)} - ${formatMoney(result.max)} ₽`,
          },
          selectedProject: selectedLeadProject,
          attachmentTokens,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || 'Не удалось отправить заявку');
      }
      setSent(true);
      setLead({ name: '', phone: '', comment: '' });
      setLeadConsent(false);
      setLeadPrivacy(false);
      setLeadTerms(false);
      setLeadWebsite('');
      setLeadFiles([]);
      setLeadFileError('');
      onLeadFilesChanged?.(0);
    } catch (error) {
      setLeadError(submissionErrorMessage(error));
    } finally {
      setLeadSending(false);
    }
  };

  const submitPartnerLead = async (event) => {
    event.preventDefault();
    if (partnerSending) return;
    setPartnerError('');
    setPartnerSent(false);
    const partnerConsentError = missingConsentMessage({
      consent: partnerConsent,
      privacy: partnerPrivacy,
      terms: partnerTerms,
    });
    if (partnerConsentError) {
      setPartnerError(partnerConsentError);
      return;
    }
    setPartnerSending(true);
    try {
      const partnerType = partnerTypes.find((item) => item.value === partnerLead.type) || partnerTypes[0];
      const response = await fetch(API + '/site/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: partnerLead.name || partnerType.label,
          phone: partnerLead.phone,
          inn: (partnerLead.inn || '').trim(),
          email: partnerLead.email,
          comment: [
            'Тип заявки: ' + partnerType.label,
            partnerLead.inn ? 'ИНН: ' + partnerLead.inn : '',
            partnerLead.region ? 'Регион: ' + partnerLead.region : '',
            partnerLead.specialization ? 'Специализация: ' + partnerLead.specialization : '',
            partnerLead.comment ? 'Комментарий: ' + partnerLead.comment : '',
            'Заявка только на проверку. Активный доступ не выдавать автоматически.',
          ].filter(Boolean).join('\n'),
          source: 'Сайт: партнерская заявка',
          budget: 0,
          page: 'public-site-partners',
          legalSource: typeof window !== 'undefined' ? window.location.href : 'public-site-partners',
          referrer: typeof document !== 'undefined' ? document.referrer : '',
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
          submittedAt: new Date().toISOString(),
          utm: utmForSubmit(),
          consentAccepted: partnerConsent,
          consentVersion: PUBLIC_CONSENT_VERSION,
          privacyAccepted: partnerPrivacy,
          privacyVersion: PRIVACY_VERSION,
          termsAccepted: partnerTerms,
          termsVersion: TERMS_VERSION,
          website: partnerWebsite,
          partnerType: partnerLead.type,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || 'Не удалось отправить заявку');
      }
      setPartnerSent(true);
      setPartnerLead({
        type: 'supplier',
        name: '',
        phone: '',
        email: '',
        inn: '',
        region: '',
        specialization: '',
        comment: '',
      });
      setPartnerConsent(false);
      setPartnerPrivacy(false);
      setPartnerTerms(false);
      setPartnerWebsite('');
    } catch (error) {
      setPartnerError(submissionErrorMessage(error));
    } finally {
      setPartnerSending(false);
    }
  };

  return {
    lead,
    setLead,
    leadConsent,
    setLeadConsent,
    leadPrivacy,
    setLeadPrivacy,
    leadTerms,
    setLeadTerms,
    leadWebsite,
    setLeadWebsite,
    sent,
    leadSending,
    leadError,
    leadFiles,
    leadFileError,
    chooseLeadFiles,
    removeLeadFile,
    partnerLead,
    setPartnerLead,
    partnerConsent,
    setPartnerConsent,
    partnerPrivacy,
    setPartnerPrivacy,
    partnerTerms,
    setPartnerTerms,
    partnerWebsite,
    setPartnerWebsite,
    partnerSending,
    partnerSent,
    partnerError,
    submitLead,
    submitPartnerLead,
  };
};
