import { phoneMask } from '../features/public-site/phoneMask';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Calculator,
  Camera,
  Check,
  ChevronRight,
  Clock,
  FileText,
  GitCompare,
  House,
  Image,
  MapPin,
  Package,
  QrCode,
  Settings,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import './PublicSitePage.css';
import '../features/public-site/PublicSiteDesign.css';
import { PublicSiteHero } from '../features/public-site/PublicSiteHero';
import {
  PUBLIC_SITE_OPERATOR,
  PROJECT_EXAMPLE_STATUS,
  projectFilters,
  workProofItems,
  trustItems,
  faqItems,
  referenceDirections,
  getReferenceProjectCards,
  findReferenceProjectByCode,
  getProjectMediaOptions,
  getProjectSpecs,
  getProjectLayoutGroups,
  getReferenceObjectCard,
  getProjectMediaSequence,
  ProjectConceptThumb,
  ProjectCardMediaPreview,
  ProjectConceptVisual,
  partnerTypes,
  publicCalcDefaults
} from '../features/public-site/publicSiteContent';
import { PublicSiteCalculatorSection } from '../features/public-site/PublicSiteCalculatorSection';
import { PublicLayoutRequestEditor } from '../features/public-site/PublicLayoutRequestEditor';
import { PublicProjectPackageSelector } from '../features/public-site/PublicProjectPackageSelector';
import { PublicProjectPaymentSchedule } from '../features/public-site/PublicProjectPaymentSchedule';
import { PublicProjectFinancing } from '../features/public-site/PublicProjectFinancing.jsx';
import PublicLeadConsent from '../features/public-site/PublicLeadConsent';
import {
  getPublicProjectHousePackage,
  getPublicProjectPaymentSchedule,
  publicProjectHousePackages,
} from '../features/public-site/publicProjectPackages';
import {
  buildPublicProjectLeadComment,
  describePublicLayoutPreferences,
} from '../features/public-site/publicProjectSelection';
import { usePublicSiteCalculator } from '../features/public-site/usePublicSiteCalculator';
import { usePublicSiteProjects } from '../features/public-site/usePublicSiteProjects';
import { usePublicSiteLeadForms } from '../features/public-site/usePublicSiteLeadForms';
import { PublicProjectComparisonPanel } from '../features/public-site/PublicProjectComparisonPanel';
import {
  buildPublicProjectComparisonItem,
  buildPublicProjectComparisonUrl,
  parsePublicProjectComparisonCodes,
  serializePublicProjectComparison,
} from '../features/public-site/publicProjectComparison';
import {
  publicPlotCheckDefaults,
  serializePublicPlotCheck,
} from '../features/public-site/publicPlotCheck';
const PublicSitePage = ({ onLogin }) => {
  const [calc, setCalc] = useState(publicCalcDefaults);
  const [showMobileActions, setShowMobileActions] = useState(false);
  const [catalogLabels, setCatalogLabels] = useState({});
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch('/project-catalog.json');
        if (!response.ok) return;
        const catalog = await response.json();
        const labels = {};
        for (const direction of catalog.directions || []) {
          const label = direction.summary?.split('·').pop().trim();
          if (label && label.startsWith('от ')) labels[direction.title] = label;
        }
        if (active) setCatalogLabels(labels);
      } catch { /* Без каталога цену направления не подменяем расчётом отдельного дома. */ }
    };
    load();
    return () => { active = false; };
  }, []);
  const [selectedReferenceId, setSelectedReferenceId] = useState(referenceDirections[0].id);
  const [selectedReferenceExample, setSelectedReferenceExample] = useState(getReferenceProjectCards(referenceDirections[0])[0].title);
  const [selectedReferenceMediaId, setSelectedReferenceMediaId] = useState('render-front');
  const [isReferenceMirrored, setIsReferenceMirrored] = useState(false);
  const [referenceActionMessage, setReferenceActionMessage] = useState('');
  const [isLayoutRequestOpen, setIsLayoutRequestOpen] = useState(false);
  const [isSimilarProjectsOpen, setIsSimilarProjectsOpen] = useState(false);
  const [layoutPreferences, setLayoutPreferences] = useState(null);
  const [plotCheck, setPlotCheck] = useState(publicPlotCheckDefaults);
  const [comparedProjectCodes, setComparedProjectCodes] = useState([]);
  const [selectedFinancing, setSelectedFinancing] = useState(null);
  const [selectedHousePackage, setSelectedHousePackage] = useState(() => (
    getPublicProjectHousePackage(getReferenceProjectCards(referenceDirections[0])[0]?.calcPatch?.package).value
  ));
  const deepLinkedReferenceRef = useRef(false);
  const comparisonDirectionRef = useRef(selectedReferenceId);
  const requestPhoneInputRef = useRef(null);

  useEffect(() => {
    const roots = [document.documentElement, document.body];
    roots.forEach((root) => root.classList.add('public-site-document'));
    return () => roots.forEach((root) => root.classList.remove('public-site-document'));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    const hero = document.querySelector('.public-hero');
    if (!hero) return undefined;

    const forms = [
      document.querySelector('#suppliers'),
      document.querySelector('#request'),
    ].filter(Boolean);

    const updateMobileActions = () => {
      const isMobile = window.matchMedia
        ? window.matchMedia('(max-width: 760px)').matches
        : window.innerWidth <= 760;
      const passedHero = window.scrollY >= hero.offsetHeight;
      const formIsVisible = forms.some((section) => {
        const bounds = section.getBoundingClientRect();
        return bounds.top < window.innerHeight && bounds.bottom > 0;
      });
      const shouldShow = isMobile && passedHero && !formIsVisible;
      setShowMobileActions((current) => (current === shouldShow ? current : shouldShow));
    };
    updateMobileActions();
    window.addEventListener('scroll', updateMobileActions, { passive: true });
    window.addEventListener('resize', updateMobileActions);
    return () => {
      window.removeEventListener('scroll', updateMobileActions);
      window.removeEventListener('resize', updateMobileActions);
    };
  }, []);

  const {
    sitePricingRules,
    sitePricingStatus,
    leadFileUploadsEnabled,
    hasPublishedProjects,
    projectCategory,
    filteredProjects,
    selectedProject,
    selectedPhoto,
    selectedPhotoIndex,
    setSelectedPhotoIndex,
    chooseProjectCategory,
    chooseProject,
  } = usePublicSiteProjects();

  const { result, updateCalc, getReferenceProjectEstimate } = usePublicSiteCalculator({
    calc,
    setCalc,
    sitePricingRules,
  });

  const selectedReference = referenceDirections.find((item) => item.id === selectedReferenceId) || referenceDirections[0];
  const selectedReferenceProjects = getReferenceProjectCards(selectedReference);
  const selectedReferenceProject = selectedReferenceProjects.find((project) => project.title === selectedReferenceExample) || selectedReferenceProjects[0];
  const similarReferenceProjects = selectedReferenceProjects.filter((project) => (
    project.code !== selectedReferenceProject?.code
  ));
  const selectedReferenceIsHouse = (selectedReferenceProject?.calcPatch?.type || selectedReference.calcPatch?.type) === 'house';
  const selectedReferenceSupportsLayoutRequest = selectedReference.layoutRequestEnabled !== false;
  const selectedReferencePackage = selectedReferenceIsHouse
    ? getPublicProjectHousePackage(selectedHousePackage)
    : null;
  const selectedReferenceCalcPatch = {
    ...selectedReference.calcPatch,
    ...(selectedReferenceProject?.calcPatch || {}),
    ...(selectedReferencePackage ? { package: selectedReferencePackage.value } : {}),
  };
  const selectedReferenceProjectForEstimate = selectedReferencePackage
    ? {
        ...selectedReferenceProject,
        calcPatch: selectedReferenceCalcPatch,
      }
    : selectedReferenceProject;
  const selectedReferenceSpecs = getProjectSpecs(selectedReference, selectedReferenceProject);
  const selectedReferenceLayoutGroups = getProjectLayoutGroups(selectedReference, selectedReferenceProject);
  const selectedReferenceMediaOptions = getProjectMediaOptions(selectedReference, selectedReferenceProject);
  const selectedReferenceMedia = selectedReferenceMediaOptions.find((item) => item.id === selectedReferenceMediaId) || selectedReferenceMediaOptions[0];
  const selectedReferenceMediaIndex = Math.max(0, selectedReferenceMediaOptions.findIndex((item) => item.id === selectedReferenceMedia?.id));
  const selectedReferenceEstimate = getReferenceProjectEstimate(selectedReference, selectedReferenceProjectForEstimate);
  const selectedReferenceObjectCard = getReferenceObjectCard(selectedReference, selectedReferenceProjectForEstimate, selectedReferenceEstimate);
  const selectedReferencePackageOptions = selectedReferenceIsHouse
    ? publicProjectHousePackages.map((packageOption) => {
        const estimate = getReferenceProjectEstimate(selectedReference, {
          ...selectedReferenceProject,
          calcPatch: {
            ...selectedReference.calcPatch,
            ...(selectedReferenceProject?.calcPatch || {}),
            package: packageOption.value,
          },
        });
        return {
          ...packageOption,
          estimateFrom: estimate.fromLabel,
          estimateRange: estimate.rangeLabel,
        };
      })
    : [];
  const selectedReferencePackageSelection = selectedReferencePackage
    ? selectedReferencePackageOptions.find((item) => item.value === selectedReferencePackage.value)
    : null;
  const selectedReferencePaymentSchedule = selectedReferencePackage
    ? getPublicProjectPaymentSchedule(selectedReferencePackage.value, selectedReferenceEstimate)
    : [];
  const comparedProjects = comparedProjectCodes
    .map((code) => selectedReferenceProjects.find((project) => project.code === code))
    .filter(Boolean)
    .map((project) => buildPublicProjectComparisonItem({
      project,
      estimate: getReferenceProjectEstimate(selectedReference, project),
    }));
  const comparisonShareUrl = typeof window !== 'undefined'
    ? buildPublicProjectComparisonUrl({
        origin: window.location.origin,
        pathname: window.location.pathname,
        selectedCode: selectedReferenceProject?.code,
        comparedCodes: comparedProjectCodes,
      })
    : '';
  const selectedReferenceComparison = serializePublicProjectComparison(
    comparedProjects,
    selectedReferenceProject?.code,
    comparisonShareUrl,
  );
  const selectedReferenceRenderCount = selectedReferenceMediaOptions.filter((item) => item.role === 'render' || item.kind === 'render').length;
  const selectedReferencePlanCount = selectedReferenceMediaOptions.filter((item) => item.role === 'plan' || item.kind === 'plan').length;
  const selectedReferenceAssetSummary = [
    { icon: Camera, label: '3D ракурсы', value: `${Math.max(1, selectedReferenceRenderCount)} шт.` },
    { icon: FileText, label: 'Планировка', value: selectedReferencePlanCount ? `${selectedReferencePlanCount} шт.` : 'В разработку' },
    { icon: Calculator, label: 'Ориентир', value: selectedReferenceEstimate.fromLabel },
    { icon: Check, label: 'Действие', value: 'в расчет' },
  ];
  const selectedReferenceDecisionFacts = [
    ['Направление', selectedReference.title],
    ['Проект', selectedReferenceProject?.code || 'карточка'],
    ['Ориентир', selectedReferenceEstimate.fromLabel],
    ['Медиа', `${selectedReferenceMediaOptions.length} вида`],
  ];
  const selectedReferenceDeepLink = selectedReferenceProject?.code
    ? `/?project=${encodeURIComponent(selectedReferenceProject.code)}#projects`
    : '/#projects';
  const selectedReferencePublicUrl = `https://stroyka26.pro${selectedReferenceDeepLink}`;
  const selectedReferenceShareUrl = typeof window !== 'undefined'
    ? new URL(selectedReferenceDeepLink, window.location.origin).toString()
    : selectedReferencePublicUrl;
  const selectedLeadProject = {
    status: PROJECT_EXAMPLE_STATUS,
    directionId: selectedReference.id,
    directionTitle: selectedReference.title,
    projectCode: selectedReferenceProject?.code || '',
    projectTitle: selectedReferenceProject?.title || selectedReference.title,
    projectArea: selectedReferenceProject?.area || '',
    projectFloors: selectedReferenceProject?.floors || '',
    projectLayout: selectedReferenceProject?.layout || selectedReference.text,
    projectVisuals: selectedReferenceProject?.visuals || '',
    projectUrl: selectedReferencePublicUrl,
    estimateRange: selectedReferenceEstimate.rangeLabel,
    estimateFrom: selectedReferenceEstimate.fromLabel,
    variant: isReferenceMirrored ? 'mirrored' : 'standard',
    variantLabel: isReferenceMirrored ? 'Зеркальный вариант' : 'Обычный вариант',
    layoutPreferences,
    package: selectedReferencePackage?.value || null,
    packageLabel: selectedReferencePackage?.label || '',
    packageDuration: selectedReferencePackage?.duration || '',
    packageIncludes: selectedReferencePackage?.includes || [],
    paymentScheduleStatus: selectedReferencePackage ? 'indicative' : null,
    paymentSchedule: selectedReferencePaymentSchedule.map(({ id, title, percent, min, max }) => ({
      id,
      title,
      percent,
      min,
      max,
    })),
    financing: selectedFinancing,
    comparison: selectedReferenceComparison,
    plotCheck: selectedReferenceIsHouse ? serializePublicPlotCheck(plotCheck) : null,
    mediaCount: selectedReferenceMediaOptions.length,
    media: selectedReferenceMediaOptions.map((item) => ({
      id: item.id,
      label: item.label,
      role: item.role,
      src: item.src || '',
    })),
  };

  const {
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
  } = usePublicSiteLeadForms({
    result,
    selectedLeadProject,
    onLeadFilesChanged: (count) => setCalc((current) => ({ ...current, files: count })),
  });

  const scrollTo = useCallback((id) => {
    if (typeof document === 'undefined') return;
    const element = document.getElementById(id);
    if (!element) return;
    let parent = element.parentElement;
    while (parent) {
      if (parent.tagName === 'DETAILS') parent.open = true;
      parent = parent.parentElement;
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
  }, []);

  const scrollToCurrentHash = useCallback(() => {
    if (typeof window === 'undefined') return;
    const id = decodeURIComponent(window.location.hash.replace(/^#/, ''));
    if (!id) return;
    [0, 120, 420].forEach((delay) => {
      setTimeout(() => scrollTo(id), delay);
    });
  }, [scrollTo]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    scrollToCurrentHash();
    window.addEventListener('hashchange', scrollToCurrentHash);
    return () => window.removeEventListener('hashchange', scrollToCurrentHash);
  }, [scrollToCurrentHash]);

  const chooseReference = useCallback((direction, project = getReferenceProjectCards(direction)[0], scrollTarget = '') => {
    const projectCard = typeof project === 'string'
      ? getReferenceProjectCards(direction).find((item) => item.title === project) || { title: project, calcPatch: {} }
      : project;
    const isHouseProject = (projectCard?.calcPatch?.type || direction.calcPatch?.type) === 'house';
    const nextPackage = isHouseProject
      ? getPublicProjectHousePackage(projectCard?.calcPatch?.package || direction.calcPatch?.package)
      : null;
    const nextCalcPatch = {
      ...direction.calcPatch,
      ...(projectCard.calcPatch || {}),
      ...(nextPackage ? { package: nextPackage.value } : {}),
    };
    const nextProjectForEstimate = nextPackage
      ? { ...projectCard, calcPatch: nextCalcPatch }
      : projectCard;
    const nextEstimate = getReferenceProjectEstimate(direction, nextProjectForEstimate);
    const nextPackageSelection = nextPackage
      ? { ...nextPackage, estimateFrom: nextEstimate.fromLabel, estimateRange: nextEstimate.rangeLabel }
      : null;
    setSelectedReferenceId(direction.id);
    setSelectedReferenceExample(projectCard.title);
    setSelectedReferenceMediaId('render-front');
    setIsReferenceMirrored(false);
    setIsLayoutRequestOpen(false);
    setIsSimilarProjectsOpen(false);
    setLayoutPreferences(null);
    setSelectedFinancing(null);
    setSelectedHousePackage(nextPackage?.value || 'turnkey');
    setCalc((current) => ({ ...current, ...nextCalcPatch }));
    setLead((current) => ({
      ...current,
      comment: buildPublicProjectLeadComment({
        direction,
        project: projectCard,
        objectFormat: getReferenceObjectCard(direction, nextProjectForEstimate, nextEstimate).format,
        projectUrl: `https://stroyka26.pro/?project=${encodeURIComponent(projectCard.code || '')}#projects`,
        packageSelection: nextPackageSelection,
      }),
    }));
    if (scrollTarget === 'calculator' || scrollTarget === true) {
      setTimeout(() => scrollTo('calculator'), 0);
    }
    if (scrollTarget === 'catalog') {
      setTimeout(() => document.querySelector('.public-project-catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
    }
  }, [getReferenceProjectEstimate, scrollTo, setLead]);

  useEffect(() => {
    if (deepLinkedReferenceRef.current) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const comparisonValue = params.get('compare');
    const comparisonFirstCode = String(comparisonValue || '').split(',')[0].trim();
    const projectCode = params.get('project') || params.get('ref') || comparisonFirstCode;
    const match = findReferenceProjectByCode(projectCode);
    if (!match) return;
    const sharedComparisonCodes = parsePublicProjectComparisonCodes(
      comparisonValue,
      getReferenceProjectCards(match.direction),
    );
    deepLinkedReferenceRef.current = true;
    comparisonDirectionRef.current = match.direction.id;
    chooseReference(match.direction, match.project, 'catalog');
    setComparedProjectCodes(sharedComparisonCodes);
  }, [chooseReference]);

  useEffect(() => {
    if (comparisonDirectionRef.current === selectedReferenceId) return;
    comparisonDirectionRef.current = selectedReferenceId;
    setComparedProjectCodes([]);
  }, [selectedReferenceId]);

  const selectSimilarReferenceProject = (project) => {
    chooseReference(selectedReference, project);
    setReferenceActionMessage(`Открыт похожий проект: ${project.title}`);
    setTimeout(() => scrollTo('selected-project-preview'), 0);
  };

  const toggleCurrentProjectComparison = () => {
    const code = selectedReferenceProject?.code;
    if (!code) return;
    if (comparedProjectCodes.includes(code)) {
      setComparedProjectCodes((current) => current.filter((item) => item !== code));
      setReferenceActionMessage(`Проект ${code} убран из сравнения`);
      return;
    }
    if (comparedProjectCodes.length >= 3) {
      setReferenceActionMessage('В сравнении уже три проекта. Уберите один, чтобы добавить другой.');
      return;
    }
    setComparedProjectCodes((current) => [...current, code]);
    setReferenceActionMessage(`Проект ${code} добавлен к сравнению`);
  };

  const removeComparedProject = (code) => {
    setComparedProjectCodes((current) => current.filter((item) => item !== code));
    setReferenceActionMessage(`Проект ${code} убран из сравнения`);
  };

  const selectComparedProject = (code) => {
    const project = selectedReferenceProjects.find((item) => item.code === code);
    if (!project) return;
    chooseReference(selectedReference, project);
    setReferenceActionMessage(`Выбран проект ${code} для расчёта`);
    setTimeout(() => scrollTo('selected-project-preview'), 0);
  };

  const sharePublicLink = async ({ url, title, text, sentMessage, copiedMessage }) => {
    if (!url) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({ title, text, url });
          setReferenceActionMessage(sentMessage);
          return;
        } catch (error) {
          if (error?.name === 'AbortError') return;
        }
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setReferenceActionMessage(copiedMessage);
        return;
      }
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand?.('copy');
      document.body.removeChild(textarea);
      if (!copied) throw new Error('copy unavailable');
      setReferenceActionMessage(copiedMessage);
    } catch {
      setReferenceActionMessage('Не удалось поделиться. Откройте ссылку ещё раз и повторите.');
    }
  };

  const shareProjectComparison = () => sharePublicLink({
    url: comparisonShareUrl,
    title: `Сравнение проектов ${comparedProjectCodes.join(', ')}`,
    text: 'Проекты СтройКа для совместного выбора',
    sentMessage: 'Ссылка на сравнение отправлена',
    copiedMessage: 'Ссылка на сравнение скопирована',
  });

  const shareSelectedReferenceProject = () => sharePublicLink({
    url: selectedReferenceShareUrl,
    title: `Проект ${selectedReferenceProject?.code || ''} — ${selectedReferenceProject?.title || selectedReference.title}`,
    text: 'Проект СтройКа для расчёта',
    sentMessage: 'Ссылка на проект отправлена',
    copiedMessage: 'Ссылка на проект скопирована',
  });

  const syncReferencePackage = (packageOption) => {
    const nextPackageSelection = selectedReferencePackageOptions.find((item) => item.value === packageOption.value);
    if (!selectedReferenceIsHouse || !nextPackageSelection) return null;
    setSelectedFinancing(null);
    setSelectedHousePackage(nextPackageSelection.value);
    setLead((current) => ({
      ...current,
      comment: buildPublicProjectLeadComment({
        direction: selectedReference,
        project: selectedReferenceProject,
        objectFormat: selectedReferenceObjectCard.format,
        projectUrl: selectedReferencePublicUrl,
        mirrored: isReferenceMirrored,
        layoutPreferences,
        packageSelection: nextPackageSelection,
      }),
    }));
    setReferenceActionMessage(`Выбрана комплектация «${nextPackageSelection.label}»`);
    return nextPackageSelection;
  };

  const chooseReferencePackage = (packageOption) => {
    const nextPackageSelection = syncReferencePackage(packageOption);
    if (!nextPackageSelection) return;
    setCalc((current) => ({ ...current, ...selectedReferenceCalcPatch, package: nextPackageSelection.value }));
  };

  const updatePublicCalculator = (field, value) => {
    updateCalc(field, value);
    if (field === 'package') syncReferencePackage({ value });
  };

  const updatePlotCheck = (field, value) => {
    setPlotCheck((current) => ({ ...current, [field]: value }));
  };

  const toggleReferenceMirror = () => {
    const nextValue = !isReferenceMirrored;
    setSelectedReferenceMediaId('render-front');
    setIsReferenceMirrored(nextValue);
    setLead((current) => ({
      ...current,
      comment: buildPublicProjectLeadComment({
        direction: selectedReference,
        project: selectedReferenceProject,
        objectFormat: selectedReferenceObjectCard.format,
        projectUrl: selectedReferencePublicUrl,
        mirrored: nextValue,
        layoutPreferences,
        packageSelection: selectedReferencePackageSelection,
      }),
    }));
    setReferenceActionMessage(nextValue ? 'Зеркальный вариант включён' : 'Обычный вариант восстановлен');
    setTimeout(() => scrollTo('selected-project-preview'), 0);
  };

  const openLayoutRequest = () => {
    setIsLayoutRequestOpen(true);
    setReferenceActionMessage('Укажите, что нужно изменить в планировке');
    setTimeout(() => scrollTo('public-layout-request-editor'), 80);
  };

  const applyLayoutRequest = ({ spaces, bathrooms, garage, notes }) => {
    const isHouseLayout = selectedReferenceIsHouse;
    const nextLayoutPreferences = { spaces, bathrooms, garage, notes, isHouseLayout };
    setLayoutPreferences(nextLayoutPreferences);
    setCalc((current) => ({ ...current, ...selectedReferenceCalcPatch }));
    setLead((current) => ({
      ...current,
      comment: buildPublicProjectLeadComment({
        direction: selectedReference,
        project: selectedReferenceProject,
        objectFormat: selectedReferenceObjectCard.format,
        projectUrl: selectedReferencePublicUrl,
        mirrored: isReferenceMirrored,
        layoutPreferences: nextLayoutPreferences,
        packageSelection: selectedReferencePackageSelection,
      }),
    }));
    setIsLayoutRequestOpen(false);
    setReferenceActionMessage('Запрос на изменение планировки добавлен в заявку');
    setTimeout(() => scrollTo('request'), 0);
  };

  const calculateSelectedReference = () => {
    setCalc((current) => ({ ...current, ...selectedReferenceCalcPatch }));
    setLead((current) => ({
      ...current,
      comment: buildPublicProjectLeadComment({
        direction: selectedReference,
        project: selectedReferenceProject,
        objectFormat: selectedReferenceObjectCard.format,
        projectUrl: selectedReferencePublicUrl,
        mirrored: isReferenceMirrored,
        layoutPreferences,
        packageSelection: selectedReferencePackageSelection,
      }),
    }));
    setReferenceActionMessage('Проект передан в калькулятор');
    setTimeout(() => scrollTo('calculator'), 0);
  };

  const openSelectedReferenceRequest = () => {
    setReferenceActionMessage(`Проект ${selectedReferenceProject?.code || ''} выбран для заявки`);
    scrollTo('request');
    requestPhoneInputRef.current?.focus({ preventScroll: true });
  };

  const chooseHeroDirection = (id) => {
    const direction = referenceDirections.find((item) => item.id === id);
    if (direction) chooseReference(direction, undefined, 'catalog');
  };

  return (
    <main className="public-site">
      <PublicSiteHero onLogin={onLogin} scrollTo={scrollTo} onChooseDirection={chooseHeroDirection} />

<section id="services" className="public-section public-services">
        <div className="public-section-head">
          <p className="public-eyebrow dark">Что делаем</p>
          <h2>Берём объект от расчёта до гарантии</h2>
          <p>Срок и условия гарантии — в договоре.</p>
        </div>
        <div className="public-service-row">
          {[
            ['Строительство домов', 'Коробка, тёплый контур, под ключ'],
            ['Ремонт и реконструкция', 'Квартиры, дома, коммерческие помещения'],
            ['Инженерные системы', 'Электрика, вода, отопление, вентиляция'],
            ['Контроль объекта', 'Фото, этапы, материалы, гарантия. Срок и условия — в договоре'],
          ].map(([title, text]) => (
            <article className="public-service" key={title}>
              <Settings size={20} />
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

<section id="objects" className="public-section public-objects">
<div id="directions" className="public-reference-board">
          <div className="public-section-head compact">
            <p className="public-eyebrow dark">Идеи для проекта</p>
            <h2>Найдите проект, в котором узнаете себя</h2>
            <p>
              Это не выполненные объекты, а понятные проект-идеи для заявки. Клиент выбирает
              направление, идею дома и отправляет её в расчёт.
            </p>
          </div>
          <div className="public-reference-layout">
            <div className="public-reference-grid" aria-label="Направления проектов">
              {referenceDirections.map((item) => {
                const isActive = selectedReference.id === item.id;
                const projectCards = getReferenceProjectCards(item);
                const mediaCount = getProjectMediaSequence(item, projectCards[0]).length;
                const planCount = getProjectMediaSequence(item, projectCards[0])
                  .filter((media) => media.role === 'plan' || media.kind === 'plan').length;
                return (
                  <button
                    className={isActive ? 'public-reference-card active' : 'public-reference-card'}
                    key={item.id}
                    type="button"
                    onClick={() => chooseReference(item, projectCards[0], 'catalog')}
                    aria-pressed={isActive}
                  >
                    <ProjectConceptThumb direction={item} project={projectCards[0]} />
                    <span className="public-reference-count">{projectCards.length} проекта</span>
                    <span className="public-reference-price">{catalogLabels[item.title] || 'Стоимость по запросу'}</span>
                    <span className="public-reference-media-note">{mediaCount} вида · {planCount} план</span>
                    <h3>{item.title}</h3>
                    <p>{item.text}</p>
                    <div>
                      {item.tags.map((tag) => <span key={tag}>{tag}</span>)}
                    </div>
                    <span className="public-reference-open">Смотреть проекты</span>
                  </button>
                );
              })}
            </div>

	            <section className="public-project-catalog" aria-label="Готовые проекты выбранного направления">
	              <div className="public-project-catalog-head">
	                <div>
	                  <p>Открытое направление</p>
	                  <h3>{selectedReference.title}</h3>
	                  <span>{selectedReference.text}</span>
	                </div>
	                <div className="public-project-catalog-badges" aria-label="Состав направления">
	                  <strong>{selectedReferenceProjects.length} проекта</strong>
                    <span>{selectedReferenceMediaOptions.length} вида</span>
                    <span>{selectedReferencePlanCount} план</span>
	                </div>
	              </div>
                <div id="projects" className="public-project-decision-bar">
                  <div className="public-project-decision-copy">
                    <span>Выбрано для расчета</span>
                    <strong>{selectedReferenceProject?.title || selectedReference.title}</strong>
                    <small>{selectedReferenceProject?.layout || selectedReference.text}</small>
                  </div>
                  <div className="public-project-decision-facts" aria-label="Кратко по выбранному проекту">
                    {selectedReferenceDecisionFacts.map(([label, value]) => (
                      <span key={label}>
                        <small>{label}</small>
                        <b>{value}</b>
                      </span>
                    ))}
                  </div>
                  <div className="public-project-decision-actions">
                    <button
                      className="public-secondary dark"
                      type="button"
                      aria-pressed={comparedProjectCodes.includes(selectedReferenceProject?.code)}
                      aria-label={`${comparedProjectCodes.includes(selectedReferenceProject?.code) ? 'Убрать' : 'Добавить'} ${selectedReferenceProject?.code} ${comparedProjectCodes.includes(selectedReferenceProject?.code) ? 'из сравнения' : 'к сравнению'}`}
                      onClick={toggleCurrentProjectComparison}
                    >
                      <GitCompare size={16} />
                      {comparedProjectCodes.includes(selectedReferenceProject?.code) ? 'В сравнении' : 'Сравнить'}
                    </button>
                    <button
                      className="public-secondary dark public-project-share-link"
                      type="button"
                      aria-label="Поделиться проектом"
                      onClick={shareSelectedReferenceProject}
                    >
                      <Share2 size={16} />
                      Поделиться
                    </button>
                    <button
                      className="public-secondary dark"
                      type="button"
                      onClick={calculateSelectedReference}
                    >
                      К расчету
                    </button>
                    <button
                      className="public-primary"
                      type="button"
                      onClick={openSelectedReferenceRequest}
                    >
                      Оставить заявку
                    </button>
                  </div>
                </div>
                {comparedProjects.length > 0 && (
                  <PublicProjectComparisonPanel
                    items={comparedProjects}
                    selectedCode={selectedReferenceProject?.code}
                    onSelect={selectComparedProject}
                    onRemove={removeComparedProject}
                    onShare={shareProjectComparison}
                  />
                )}
	              <div className="public-project-catalog-main">
	                <div className="public-project-visual-column">
	                  <div className="public-project-thumb-grid" aria-label="Варианты проекта">
	                    {selectedReferenceProjects.map((project) => {
	                      const projectEstimate = getReferenceProjectEstimate(selectedReference, project);
                        const projectMediaSequence = getProjectMediaSequence(selectedReference, project).slice(0, 4);
	                      return (
	                        <button
	                          className={selectedReferenceProject?.title === project.title ? 'active' : ''}
                          type="button"
	                          key={project.code}
	                          onClick={() => chooseReference(selectedReference, project)}
	                        >
	                          <ProjectCardMediaPreview direction={selectedReference} project={project} />
	                          <span className="public-project-card-copy">
	                            <b>{project.code}</b>
	                            <span className="public-project-card-status">{PROJECT_EXAMPLE_STATUS}</span>
	                            <strong>{project.title}</strong>
	                            <small>{project.area} · {project.floors}</small>
	                            <span className="public-project-card-price">Примерная стоимость: {projectEstimate.rangeLabel}</span>
                              <span className="public-project-card-sequence">
                                {projectMediaSequence.map((media) => (
                                  <i key={media.id}>
                                    <b>{media.number}</b>
                                    {media.compactLabel}
                                  </i>
                                ))}
                              </span>
	                            <em>{project.visuals}</em>
	                          </span>
	                        </button>
	                      );
	                    })}
	                  </div>
	                  <div
                      id="selected-project-preview"
                      className={isReferenceMirrored ? 'public-project-hero-visual mirrored' : 'public-project-hero-visual'}
                    >
	                    <ProjectConceptVisual
	                      direction={selectedReference}
	                      project={selectedReferenceProject}
	                      media={selectedReferenceMedia}
	                    />
                    {(selectedReferenceMedia?.kind === 'render' || selectedReferenceMedia?.role === 'render') && (
	                      <>
	                        <span className="public-project-ready-ribbon">Проект-идея</span>
	                        <span className="public-project-discount">10%</span>
	                      </>
	                    )}
                      <span className="public-project-media-counter">
                        {selectedReferenceMediaIndex + 1} / {selectedReferenceMediaOptions.length}
                        <b>{selectedReferenceMedia?.label || 'Визуал'}</b>
                      </span>
	                  </div>
                    <div className="public-project-media-head">
                      <span>Состав проекта</span>
                      <strong>{selectedReferenceMediaOptions.length} материала для просмотра</strong>
                    </div>
	                  <div className="public-project-media-strip" style={{ '--media-count': selectedReferenceMediaOptions.length }} aria-label="Медиа проекта">
	                    {selectedReferenceMediaOptions.map((media, index) => (
	                      <button
	                        className={selectedReferenceMedia.id === media.id ? 'active' : ''}
	                        type="button"
	                        key={media.id}
	                        onClick={() => setSelectedReferenceMediaId(media.id)}
	                      >
                          <span className="public-project-media-option-visual">
                            <ProjectConceptVisual
                              direction={selectedReference}
                              project={selectedReferenceProject}
                              media={media}
                              compact
                            />
                            <b>{index + 1}</b>
                          </span>
	                        <span>{media.label}</span>
	                      </button>
	                    ))}
	                  </div>
                    <div className="public-project-asset-summary" aria-label="Комплектация карточки проекта">
                      {selectedReferenceAssetSummary.map((item) => {
                        const AssetIcon = item.icon;
                        return (
                          <span key={item.label}>
                            <AssetIcon size={15} />
                            <small>{item.label}</small>
                            <b>{item.value}</b>
                          </span>
                        );
                      })}
                    </div>
	                </div>

                <div className="public-project-spec-column">
                  <div className="public-project-spec-intro">
                  <p className="public-tool-kicker">Каталог идей для строительства</p>
                  <h3>{selectedReferenceProject?.title || selectedReference.title}</h3>
                  <p>{selectedReferenceProject?.layout || selectedReference.text}</p>
                  </div>
                  <p className="public-project-concept-note">{selectedReferenceProject?.code === 'B2-02'
                    ? 'B2-02 — фасадная концепция, а не готовый архитектурный проект. Непроверенные схемы этажей сняты с показа. Планировку, размеры и конструктив разрабатываем после уточнения задания.'
                    : 'Визуализации и схемы помогают обсудить будущий дом. Для строительства необходим проект, адаптированный к участку и согласованной комплектации.'}</p>
                  {selectedReferenceProject?.code !== 'B2-02' && <details className="public-design-details"><summary>Состав помещений и планировка<span aria-hidden="true">+</span></summary><div className="public-design-details-content"><div className="public-project-layout-card">
                    <span>Планировочное решение</span>
                    {selectedReferenceLayoutGroups.map((group) => (
                      <div key={group.title}>
                        <strong>{group.title}</strong>
                        <ul>
                          {group.items.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div></div></details>}
                  {selectedReferenceIsHouse && (
                    <PublicProjectPackageSelector
                      packages={selectedReferencePackageOptions}
                      selectedValue={selectedReferencePackage.value}
                      onSelect={chooseReferencePackage}
                    />
                  )}
                  <div className="public-project-cost-panel">
                    <span>
                      {selectedReferencePackage
                        ? `Ориентир: ${selectedReferencePackage.label}`
                        : 'Примерная стоимость этого проекта'}
                    </span>
                    <strong className="public-design-price-range">
                      {selectedReferenceEstimate.rangeLabel.split(' - ').map((amount, index) => (
                        <span key={index}>{index > 0 ? '– ' : ''}{amount}</span>
                      ))}
                    </strong>
                    <small>Ориентир для сайта. Точная сумма зависит от замера, проекта, грунтов, материалов и комплектации.</small>
                  </div>
                  {selectedReferencePackage && (
                    <details className="public-design-details"><summary>График оплаты по этапам<span aria-hidden="true">+</span></summary><div className="public-design-details-content"><PublicProjectPaymentSchedule
                      packageLabel={selectedReferencePackage.label}
                      stages={selectedReferencePaymentSchedule}
                    /></div></details>
                  )}
                  {selectedReferenceIsHouse && (
                    <details className="public-design-details"><summary>Ипотека и рассрочка — предварительный расчёт<span aria-hidden="true">+</span></summary><div className="public-design-details-content"><PublicProjectFinancing
                      key={`${selectedReferenceProject?.code || selectedReference.id}-${selectedReferencePackage?.value || 'project'}`}
                      estimate={selectedReferenceEstimate}
                      selectedFinancing={selectedFinancing}
                      onApply={(financing) => {
                        setSelectedFinancing(financing);
                        setReferenceActionMessage(`${financing.modeLabel} добавлена в заявку`);
                      }}
                    /></div></details>
                  )}
                  <details className="public-design-details"><summary>Что войдёт в паспорт объекта<span aria-hidden="true">+</span></summary><div className="public-design-details-content"><div className="public-generated-object-card">
                    <div className="public-generated-object-head">
                      <span>{selectedReferenceObjectCard.status}</span>
                      <b>{selectedReferenceObjectCard.code}</b>
                    </div>
                    <h4>{selectedReferenceObjectCard.format}</h4>
                    <p>{selectedReferenceObjectCard.summary}</p>
                    <div className="public-generated-object-facts">
                      {selectedReferenceObjectCard.facts.map(([label, value]) => (
                        <span key={label}>
                          <small>{label}</small>
                          <strong>{value}</strong>
                        </span>
                      ))}
                    </div>
                    <div className="public-generated-object-flow">
                      {selectedReferenceObjectCard.stages.map((stage, index) => (
                        <span key={stage}>
                          <b>{index + 1}</b>
                          {stage}
                        </span>
                      ))}
                    </div>
                    <div className="public-generated-object-output">
                      {selectedReferenceObjectCard.deliverables.map((item) => (
                        <span key={item}>
                          <Check size={14} />
                          {item}
                        </span>
                      ))}
                    </div>
                  </div></div></details>
                  <dl className="public-project-spec-list">
                    {selectedReferenceSpecs.map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                  {selectedReferenceIsHouse && (
                    <button
                      className="public-project-outline"
                      type="button"
                      aria-pressed={isReferenceMirrored}
                      onClick={toggleReferenceMirror}
                    >
                      {isReferenceMirrored ? 'Вернуть обычный вариант' : 'Показать зеркальный вариант'}
                    </button>
                  )}
                  {selectedReferenceSupportsLayoutRequest && (
                    <button
                      className="public-project-editor"
                      type="button"
                      aria-expanded={isLayoutRequestOpen}
                      aria-controls="public-layout-request-editor"
                      onClick={openLayoutRequest}
                    >
                      Изменить планировку в заявке
                    </button>
                  )}
                  {selectedReferenceSupportsLayoutRequest && isLayoutRequestOpen && (
                    <PublicLayoutRequestEditor
                      key={selectedReferenceProject?.code || selectedReference.id}
                      projectTitle={selectedReferenceProject?.title || selectedReference.title}
                      initialSpaces={layoutPreferences?.spaces ?? (selectedReferenceIsHouse
                        ? Number(selectedReferenceProject?.calcPatch?.bedrooms) || Number.parseInt(selectedReferenceSpecs.find(([label]) => label === 'Количество спален')?.[1], 10) || 3
                        : Number(selectedReferenceProject?.calcPatch?.rooms) || 1)}
                      initialBathrooms={layoutPreferences?.bathrooms ?? (Number(selectedReferenceProject?.calcPatch?.bathrooms) || 1)}
                      initialGarage={layoutPreferences?.garage ?? String(selectedReferenceSpecs.find(([label]) => label === 'Гараж')?.[1] || '').toLowerCase() === 'есть'}
                      initialNotes={layoutPreferences?.notes || ''}
                      isHouseLayout={selectedReferenceIsHouse}
                      onApply={applyLayoutRequest}
                      onCancel={() => setIsLayoutRequestOpen(false)}
                    />
                  )}
                  <button
                    className="public-project-outline"
                    type="button"
                    aria-expanded={isSimilarProjectsOpen}
                    aria-controls="public-similar-projects"
                    onClick={() => setIsSimilarProjectsOpen((current) => !current)}
                  >
                    Похожие проекты ({similarReferenceProjects.length})
                  </button>
                  {isSimilarProjectsOpen && (
                    <div
                      id="public-similar-projects"
                      className="public-project-similar-list"
                      role="region"
                      aria-label="Похожие проекты"
                    >
                      <strong>Выберите другой вариант</strong>
                      {similarReferenceProjects.map((project) => (
                        <button
                          key={project.code || project.title}
                          type="button"
                          onClick={() => selectSimilarReferenceProject(project)}
                        >
                          <span>{project.code}</span>
                          <b>{project.title}</b>
                          <small>{project.area}</small>
                          <ChevronRight size={16} />
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="public-project-action-status" role="status" aria-live="polite">
                    {referenceActionMessage}
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>
        {hasPublishedProjects && <>
          <div className="public-section-head">
            <p className="public-eyebrow dark">Объекты</p>
            <h2>Галерея выполненных и текущих объектов</h2>
            <p>Опубликованные фотографии, этапы и показатели объектов.</p>
          </div>

        <div className="public-gallery-tabs" aria-label="Фильтр проектов">
          {projectFilters.map((filter) => (
            <button
              className={projectCategory === filter.value ? 'active' : ''}
              type="button"
              key={filter.value}
              onClick={() => chooseProjectCategory(filter.value)}
            >
              {filter.label}
            </button>
          ))}
        </div>

        <div className="public-gallery">
          <article className="public-gallery-feature">
            <div className="public-gallery-image">
              <img src={selectedPhoto} alt={selectedProject.title} />
              <div className="public-gallery-image-badge">
                <Camera size={16} />
                {selectedProject.images.length} фото в объекте
              </div>
            </div>
            <div className="public-gallery-thumbs">
              {selectedProject.images.map((imageUrl, index) => (
                <button
                  className={selectedPhotoIndex === index ? 'active' : ''}
                  type="button"
                  key={imageUrl}
                  onClick={() => setSelectedPhotoIndex(index)}
                  aria-label={`Фото ${index + 1}: ${selectedProject.title}`}
                >
                  <img src={imageUrl} alt="" />
                </button>
              ))}
            </div>
          </article>

          <aside className="public-gallery-info">
            <div className="public-gallery-info-top">
              <div>
                <p className="public-tool-kicker">{selectedProject.isLive ? 'Текущий объект' : 'Завершённый объект'}</p>
                <h3>{selectedProject.title}</h3>
                <span><MapPin size={14} /> {selectedProject.location} · {selectedProject.year}</span>
              </div>
              <strong>{selectedProject.progress}%</strong>
            </div>

            {selectedProject.summary && <p className="public-gallery-summary">{selectedProject.summary}</p>}

            <div className="public-gallery-progress">
              <i style={{ width: `${selectedProject.progress}%` }} />
            </div>

            <div className="public-gallery-metrics">
              <div><span>Площадь</span><b>{selectedProject.area}</b></div>
              <div><span>Срок</span><b>{selectedProject.term}</b></div>
              <div><span>Бюджет</span><b>{selectedProject.price}</b></div>
              <div><span>Этап</span><b>{selectedProject.stage}</b></div>
            </div>

            <div className="public-gallery-proof">
              <p><Image size={16} /> {selectedProject.result}</p>
              <p><ShieldCheck size={16} /> {selectedProject.passport}</p>
              <p><QrCode size={16} /> Можно открыть цифровой паспорт объекта</p>
            </div>

            <div className="public-gallery-tags">
              {selectedProject.tags.map((tag) => <span key={tag}>{tag}</span>)}
            </div>
            <button className="public-gallery-cta" type="button" onClick={() => scrollTo('calculator')}>
              Рассчитать похожий объект
              <ChevronRight size={16} />
            </button>
          </aside>
        </div>

        <div className="public-project-strip">
          {filteredProjects.map((project) => (
            <button
              className={selectedProject.id === project.id ? 'active' : ''}
              type="button"
              key={project.id}
              onClick={() => chooseProject(project.id)}
            >
              <img src={project.images[0]} alt="" />
              <span>
                <b>{project.title}</b>
                <small>{project.area} · {project.stage}</small>
              </span>
            </button>
          ))}
        </div>
        </>}

        <div id="work-proof" className="public-work-proof">
          <div className="public-section-head compact">
            <p className="public-eyebrow dark">Контроль на каждом этапе</p>
            <h2>Всё важное об объекте — под рукой</h2>
            <p>
              Примеры того, что можно отслеживать в кабинете:
              фото, материалы, ход работ и документы. Изображения иллюстрируют возможности сервиса.
            </p>
          </div>
          <div className="public-work-grid">
            {workProofItems.map((item) => (
              <article className="public-work-card" key={item.title}>
                <img src={item.image} alt={item.title} />
                <div>
                  <span><item.icon size={15} /> {item.metric}</span>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                </div>
              </article>
            ))}
          <article className="public-work-card public-design-document-card">
            <img src="/site-assets/illustrations/generated/project-dossier.jpg" alt="Иллюстрация: чертежи, фотографии этапов строительства и планшет с документами объекта" loading="lazy" />
            <div><span><ShieldCheck size={15}/> Документы</span><h3>История вашего объекта</h3><p>Смета, акты, фото и гарантийные сведения собраны в цифровом паспорте. Срок и условия гарантии — в договоре.</p></div>
          </article></div>
        </div>


      </section>

<section className="public-design-tools-section public-section"><div className="public-section-head"><p className="public-eyebrow dark">От идеи к смете</p><h2>Давайте посчитаем ваш объект.</h2><p>Площадь, материалы, участок и комплектация — всё учитывается в одном расчёте.</p></div><div className="public-hero-tools">
          <PublicSiteCalculatorSection
            calc={calc}
            updateCalc={updatePublicCalculator}
            result={result}
            pricingStatus={sitePricingStatus}
            scrollTo={scrollTo}
            leadFileUploadsEnabled={leadFileUploadsEnabled}
            leadFiles={leadFiles}
            leadFileError={leadFileError}
            chooseLeadFiles={chooseLeadFiles}
            removeLeadFile={removeLeadFile}
            plotCheck={plotCheck}
            updatePlotCheck={updatePlotCheck}
          />

          <section id="passport" className="public-passport" aria-label="Цифровой паспорт объекта">
            <div className="public-passport-top">
              <div>
                <p className="public-tool-kicker">Демонстрационный пример · данные условные</p>
                <h2>Цифровой паспорт объекта</h2>
              </div>
              <div className="public-passport-status">
                <Check size={15} />
                Пример статуса
              </div>
            </div>

            <div className="public-object-card">
              <div>
                <strong>Условный объект · дом 142 м²</strong>
                <span><MapPin size={14} /> Пример этапа: тёплый контур</span>
              </div>
              <b>68%</b>
            </div>

            <div className="public-passport-line">
              {['Смета', 'Материалы', 'Работы', 'Приёмка', 'Гарантия'].map((item, index) => (
                <div className={index < 3 ? 'done' : ''} key={item}>
                  <i />
                  <span>{item}</span>
                </div>
              ))}
            </div>

            <div className="public-passport-grid">
              <div className="public-passport-photo">
                <img
                  src="/site-assets/illustrations/unsplash/photo-1503387762-592deb58ef4e.webp"
                  alt="Иллюстрация демонстрационного цифрового паспорта, не фото объекта СтройКа"
                />
                <span>Иллюстрация · не фотоотчёт с объекта</span>
              </div>
              <div className="public-proof-list">
                <p><Package size={16} /> Материалы: пример учёта</p>
                <p><FileText size={16} /> Этапы: пример подтверждения</p>
                <p><Clock size={16} /> Сроки: пример статуса</p>
                <p><QrCode size={16} /> QR-проверка: демонстрация</p>
              </div>
            </div>
          </section>
        </div></section>

<section id="trust" className="public-section public-trust">
        <div className="public-section-head">
          <p className="public-eyebrow dark">Почему удобно</p>
          <h2>Больше ясности. На каждом этапе.</h2>
          <p>
            Клиент выбирает проект и отправляет его в расчёт, а команда получает
            понятную заявку с контекстом: что выбрано, какой ориентир стоимости и какие файлы приложены.
          </p>
        </div>
        <div className="public-trust-grid">
          {trustItems.map((item) => (
            <article className="public-trust-card" key={item.title}>
              <span><item.icon size={18} /></span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </article>
          ))}
        </div>
      </section>

<section id="process" className="public-section public-process">
        <div className="public-section-head">
          <p className="public-eyebrow dark">Как ведём объект</p>
          <h2>От первого разговора до готового объекта</h2>
        </div>
        <div className="public-process-grid">
          {[
            ['1', 'Заявка', 'Клиент оставляет расчёт и контакты'],
            ['2', 'Смета', 'Команда уточняет объём и стоимость'],
            ['3', 'Стройка', 'Фиксируем этапы, материалы и фотоотчёты'],
            ['4', 'Паспорт и гарантия', 'Передаём документы и историю выполненных работ. Срок и условия гарантии — в договоре'],
          ].map(([num, title, text]) => (
            <article className="public-process-item" key={title}>
              <b>{num}</b>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

<section id="faq" className="public-section public-faq">
        <div className="public-section-head">
          <p className="public-eyebrow dark">Частые вопросы</p>
          <h2>Ответы до начала работ</h2>
        </div>
        <div className="public-faq-grid">
          {faqItems.map((item) => (
            <article className="public-faq-card" key={item.question}>
              <h3>{item.question}</h3>
              <p>{item.answer}</p>
            </article>
          ))}
        </div>
      </section>

<section id="request" className="public-section public-request">
        <div className="public-request-intro">
          <p className="public-eyebrow dark">Точная смета</p>
          <h2>Оставьте заявку на расчёт</h2>
          <p>
            Сохраним выбранный проект и параметры расчёта. Свяжемся с вами,
            уточним детали и подготовим смету под вашу задачу.
          </p>
        </div>
        <form className="public-request-form" onSubmit={submitLead}>
          <div className="public-request-selected">
            <span>В заявку попадёт</span>
            <strong>{selectedLeadProject.projectTitle}</strong>
            <small>
              {selectedLeadProject.directionTitle} · {selectedLeadProject.projectCode || 'проект'} · {selectedLeadProject.estimateRange}
            </small>
            {selectedReferencePackage && (
              <small>Комплектация: {selectedReferencePackage.label} · {selectedReferencePackage.duration}</small>
            )}
            {leadFiles.length > 0 && (
              <small>Приложено файлов: {leadFiles.length}</small>
            )}
            {selectedLeadProject.plotCheck && (
              <small>
                Участок: заполнено {selectedLeadProject.plotCheck.completed} из {selectedLeadProject.plotCheck.total}
                {' · '}проверить пунктов: {selectedLeadProject.plotCheck.reviewItems.length}
              </small>
            )}
            {selectedLeadProject.financing && (
              <small>
                {selectedLeadProject.financing.modeLabel}: {selectedLeadProject.financing.monthlyRange}
              </small>
            )}
            {selectedLeadProject.comparison && (
              <small>
                Сравнивались: {selectedLeadProject.comparison.items.map((item) => item.code).join(', ')}
              </small>
            )}
            <small>
              {selectedLeadProject.variantLabel}
              {layoutPreferences ? ` · ${describePublicLayoutPreferences(layoutPreferences)}` : ''}
            </small>
            <button type="button" onClick={() => scrollTo('projects')}>Изменить проект</button>
          </div>
          <label className="public-honeypot" aria-hidden="true">
            Сайт
            <input
              value={leadWebsite}
              onChange={(event) => setLeadWebsite(event.target.value)}
              autoComplete="off"
              tabIndex={-1}
            />
          </label>
          <label className="public-request-contact-field">
            Имя
            <input className="ym-disable-keys ym-hide-content" value={lead.name} onChange={(event) => setLead({ ...lead, name: event.target.value })} placeholder="Как к вам обращаться" />
          </label>
          <label className="public-request-contact-field">
            Телефон
            <input
              ref={requestPhoneInputRef}
              className="ym-disable-keys ym-hide-content"
              value={lead.phone}
              onChange={(event) => setLead({ ...lead, phone: phoneMask(event.target.value) })}
              placeholder="+7"
              required
            />
          </label>
          <label>
            Комментарий
            <textarea className="ym-disable-keys ym-hide-content" value={lead.comment} onChange={(event) => setLead({ ...lead, comment: event.target.value })} placeholder="Адрес, сроки, что нужно построить" />
          </label>
          <PublicLeadConsent
            checked={leadConsent}
            onChange={setLeadConsent}
            privacyChecked={leadPrivacy}
            onPrivacyChange={setLeadPrivacy}
            termsChecked={leadTerms}
            onTermsChange={setLeadTerms}
          />
          <button className="public-primary" type="submit" disabled={leadSending || !leadConsent || !leadPrivacy || !leadTerms}>
            {leadSending ? 'Отправляем...' : 'Отправить заявку'}
          </button>
          {sent && <p className="public-form-success">Заявка отправлена в CRM. Менеджер или директор увидит её в разделе заявок.</p>}
          {leadError && <p className="public-form-error" role="alert">{leadError}</p>}
        </form>
      </section>

<details className="public-design-details"><summary>Партнёрам: поставщики, мастера и бригады<span aria-hidden="true">+</span></summary><div className="public-design-details-content"><section id="suppliers" className="public-section public-suppliers">
        <div className="public-supplier-copy">
          <p className="public-eyebrow dark">Партнёрам</p>
          <h2>Давайте строить вместе</h2>
          <p>
            Мы не создаём активный доступ с публичного сайта автоматически. Заявка попадает
            в CRM, директор или ответственный сотрудник проверяет данные и только потом
            выдаёт кабинет, договор или приглашение.
          </p>
          <div className="public-partner-types">
            {partnerTypes.map((item) => (
              <button
                key={item.value}
                type="button"
                className={partnerLead.type === item.value ? 'active' : ''}
                onClick={() => setPartnerLead({ ...partnerLead, type: item.value })}
              >
                <span><item.icon size={15} /> {item.label}</span>
                <small>{item.note}</small>
              </button>
            ))}
          </div>
        </div>
        <form className="public-partner-form" onSubmit={submitPartnerLead}>
          <label className="public-honeypot" aria-hidden="true">
            Сайт
            <input
              value={partnerWebsite}
              onChange={(event) => setPartnerWebsite(event.target.value)}
              autoComplete="off"
              tabIndex={-1}
            />
          </label>
          <label>
            Компания или ФИО
            <input className="ym-disable-keys ym-hide-content" value={partnerLead.name} onChange={(event) => setPartnerLead({ ...partnerLead, name: event.target.value })} placeholder="Название или имя" />
          </label>
          <label>
            Телефон
            <input className="ym-disable-keys ym-hide-content" value={partnerLead.phone} onChange={(event) => setPartnerLead({ ...partnerLead, phone: phoneMask(event.target.value) })} placeholder="+7" required />
          </label>
          <label>
            Email
            <input className="ym-disable-keys ym-hide-content" type="email" value={partnerLead.email} onChange={(event) => setPartnerLead({ ...partnerLead, email: event.target.value })} placeholder="mail@company.ru" />
          </label>
          <label>
            ИНН
            <input className="ym-disable-keys ym-hide-content" inputMode="numeric" value={partnerLead.inn} onChange={(event) => setPartnerLead({ ...partnerLead, inn: event.target.value })} placeholder="Для проверки компании или ИП" />
          </label>
          <label>
            Регион работы
            <input className="ym-disable-keys ym-hide-content" value={partnerLead.region} onChange={(event) => setPartnerLead({ ...partnerLead, region: event.target.value })} placeholder="Ставропольский край" />
          </label>
          <label>
            Специализация
            <input className="ym-disable-keys ym-hide-content" value={partnerLead.specialization} onChange={(event) => setPartnerLead({ ...partnerLead, specialization: event.target.value })} placeholder="Материалы или виды работ" />
          </label>
          <label>
            Дополнительная информация
            <textarea className="ym-disable-keys ym-hide-content" value={partnerLead.comment} onChange={(event) => setPartnerLead({ ...partnerLead, comment: event.target.value })} placeholder="Опыт, условия работы, примеры объектов" />
          </label>
          <PublicLeadConsent
            checked={partnerConsent}
            onChange={setPartnerConsent}
            privacyChecked={partnerPrivacy}
            onPrivacyChange={setPartnerPrivacy}
            termsChecked={partnerTerms}
            onTermsChange={setPartnerTerms}
          />
          <button className="public-primary" type="submit" disabled={partnerSending || !partnerConsent || !partnerPrivacy || !partnerTerms}>
            {partnerSending ? 'Отправляем...' : 'Отправить на проверку'}
          </button>
          <button className="public-secondary dark" type="button" onClick={onLogin}>Уже есть доступ</button>
          {partnerSent && <p className="public-form-success">Заявка отправлена в CRM на проверку.</p>}
          {partnerError && <p className="public-form-error" role="alert">{partnerError}</p>}
        </form>
      </section></div></details>

<details className="public-design-details"><summary>Реквизиты и обработка персональных данных<span aria-hidden="true">+</span></summary><div className="public-design-details-content"><section id="privacy" className="public-section public-legal">
        <div className="public-section-head">
          <p className="public-eyebrow dark">Юридическая информация</p>
          <h2>Политика обработки персональных данных</h2>
          <p>
            Заявки с сайта передаются в CRM для обратной связи, расчёта и подготовки предложения.
            Оператор сайта — {PUBLIC_SITE_OPERATOR.name} (ИНН {PUBLIC_SITE_OPERATOR.inn},
            ОГРНИП {PUBLIC_SITE_OPERATOR.ogrnip}). Адрес: {PUBLIC_SITE_OPERATOR.address}.
          </p>
        </div>
        <div className="public-legal-grid">
          <article>
            <h3>Что обрабатываем</h3>
            <p>
              Имя и телефон; если указаны — email, ИНН, регион и специализация партнёра;
              текст обращения, параметры расчёта и выбранный проект, приложенные PDF и изображения,
              а также IP, User-Agent, referrer и UTM-метки.
            </p>
          </article>
          <article>
            <h3>Зачем</h3>
            <p>
              Чтобы ответить на обращение, подготовить расчёт или предложение, проверить партнёрскую
              заявку и сохранить историю обращения в CRM.
            </p>
          </article>
          <article>
            <h3>Согласие</h3>
            <p>
              Заявка отправляется только после отметки согласия. Отозвать согласие можно
              по адресу {PUBLIC_SITE_OPERATOR.address}, по телефону {PUBLIC_SITE_OPERATOR.phone}{' '}
              или на {PUBLIC_SITE_OPERATOR.privacyEmail}. Заявки с сайта без активности в течение
              12 месяцев автоматически удаляются, если они не переведены в проект или договор.
            </p>
          </article>
          <article>
            <h3>Реклама</h3>
            <p>
              Рекламные сообщения и массовые рассылки не отправляются без отдельного
              согласия пользователя.
            </p>
          </article>
        </div>
        <div className="public-legal-note">
          <strong>Не является публичной офертой.</strong>
          Предварительные расчёты на сайте носят информационный характер.
          Итоговая цена, сроки, состав работ и материалов фиксируются в договоре и смете.
        </div>
        <div className="public-requisites">
          <span>Оператор: {PUBLIC_SITE_OPERATOR.name}</span>
          <span>ИНН: {PUBLIC_SITE_OPERATOR.inn} · ОГРНИП: {PUBLIC_SITE_OPERATOR.ogrnip}</span>
          <span>Адрес: {PUBLIC_SITE_OPERATOR.address}</span>
          <span>Телефон: <a href="tel:+79097638505">{PUBLIC_SITE_OPERATOR.phone}</a></span>
          <span>Сайт: {PUBLIC_SITE_OPERATOR.site}</span>
          <span>По персональным данным: {PUBLIC_SITE_OPERATOR.privacyEmail}</span>
          <span>Заявки: {PUBLIC_SITE_OPERATOR.leadEmail}</span>
          <span><a href="/our-objects.html">Наши объекты</a></span>
          <span><a href="/project-catalog.html">Каталог проектов</a></span>
          <span><a href="/privacy.html" target="_blank" rel="noopener noreferrer">Политика</a></span>
          <span><a href="/soglasie.html" target="_blank" rel="noopener noreferrer">Согласие</a></span>
          <span><a href="/terms.html">Условия</a></span>
          <span><a href="/contacts.html">Контакты</a></span>
        </div>
      </section></div></details>

<footer className="public-design-footer"><div><strong>Строй<span>Ка</span></strong><p>Строительство с понятным планом.</p></div><div><a href={'tel:+' + PUBLIC_SITE_OPERATOR.phone.replace(/\D/g, '')}>{PUBLIC_SITE_OPERATOR.phone}</a><a href={'mailto:' + PUBLIC_SITE_OPERATOR.leadEmail}>{PUBLIC_SITE_OPERATOR.leadEmail}</a><a href="/our-objects.html">Наши объекты</a><a href="/contacts.html">Контакты и реквизиты</a><a href="/privacy.html">Политика обработки данных</a><a href="/soglasie.html">Согласие на обработку данных</a><button type="button" className="stroyka-cookie-settings" data-cookie-settings="1" onClick={() => window.stroykaOpenCookieSettings?.()}>Настройки cookies</button></div><small>{PUBLIC_SITE_OPERATOR.name}<br/>ИНН {PUBLIC_SITE_OPERATOR.inn} · ОГРНИП {PUBLIC_SITE_OPERATOR.ogrnip}</small></footer>

{showMobileActions ? (
        <nav className="public-mobile-actions" aria-label="Быстрые действия">
          <button type="button" onClick={() => scrollTo('projects')}>
            <House size={18} />
            Проекты
          </button>
          <button className="primary" type="button" onClick={() => scrollTo('request')}>
            <Calculator size={18} />
            Заявка
          </button>
        </nav>
      ) : null}
</main>
  );
};

export default PublicSitePage;
