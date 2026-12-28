import { db } from './db';
import { BreakdownProblem, VehicleCategory } from '../types';
import {
  calculateRouteAndEta,
  estimateRoadDistanceAndEta,
  getGpsFreshnessStatus,
  validateCoordinates
} from './routingService';

export interface MechanicMatchResult {
  mechanicId: string;
  name: string;
  avatar: string;
  workshopName: string;
  experienceYears: number;
  rating: number;
  reviewCount: number;
  isVerified: boolean;
  distanceKm: number;
  straightLineDistanceKm: number;
  roadDistanceKm: number;
  distanceSource: 'routing_service' | 'haversine_estimate';
  etaMinutes: number;
  etaSource: 'routing_service' | 'haversine_estimate';
  baseServiceFee: number;
  hourlyRate: number;
  matchingScore: number;
  knnDistance: number;
  skills: string[];
  equipment: string[];
  supportedVehicleTypes: string[];
  matchedEquipment: string[];
  missingEquipment: string[];
  matchedSkills: string[];
  isBusy: boolean;
  isWithinRadius: boolean;
  supportsVehicle: boolean;
  gpsStatus: 'live' | 'stale' | 'disconnected';
  lastLocationUpdatedAt?: string;
  isFallback: boolean;
  fallbackReason?: string;
}

export interface MatchingOutcome {
  matches: MechanicMatchResult[];
  fallbackApplied: boolean;
  fallbackReason?: string;
  suggestions: string[];
  counts: {
    totalMechanics: number;
    onlineMechanics: number;
    verifiedOnlineMechanics: number;
    offlineMechanics: number;
    unverifiedMechanics: number;
    busyMechanics: number;
    missingGpsMechanics: number;
    outsideRadiusMechanics: number;
    incompatibleMechanics: number;
    suitableMechanics: number;
    nearestCandidateKm?: number | null;
  };
}

const PROBLEM_SKILL_KEYWORDS: Record<string, string[]> = {
  vehicle_wont_start: ['start', 'ignition', 'starter', 'battery', 'electrical', 'engine'],
  flat_tyre: ['tyre', 'tire', 'puncture', 'wheel', 'tube'],
  battery_dead: ['battery', 'jump', 'alternator', 'electrical', 'starter'],
  engine_problem: ['engine', 'ecu', 'obd', 'diagnostic', 'clutch', 'spark', 'misfire'],
  brake_problem: ['brake', 'caliper', 'bleed', 'pad', 'suspension'],
  overheating: ['coolant', 'radiator', 'overheat', 'cooling', 'hose', 'engine'],
  fuel_problem: ['fuel', 'petrol', 'diesel', 'pump', 'priming'],
  electrical_problem: ['electrical', 'wiring', 'fuse', 'alternator', 'starter', 'ecu', 'light'],
  accident_damage: ['accident', 'body', 'tow', 'towing', 'recovery', 'bumper', 'suspension'],
  key_lock_problem: ['key', 'lock', 'lockout', 'fob'],
  towing: ['tow', 'towing', 'flatbed', 'recovery', 'winch'],
  other: ['diagnostic', 'repair', 'inspection', 'mechanic']
};

function matchesTextToken(haystack: string[], needle: string): boolean {
  const n = needle.toLowerCase();
  const nTokens = n.split(/[\s/_-]+/).filter(t => t.length >= 3);
  return haystack.some(item => {
    const h = item.toLowerCase();
    if (h.includes(n) || n.includes(h)) return true;
    return nTokens.some(tok => h.includes(tok));
  });
}

export function evaluateMechanicCompatibility(params: {
  equipment: string[];
  skills: string[];
  problemTypes: BreakdownProblem[];
  requiredEquipment: string[];
}) {
  const { equipment, skills, problemTypes, requiredEquipment } = params;
  const selectedProblems: BreakdownProblem[] =
    problemTypes.length > 0 ? problemTypes : ['other'];
  const skillKeywords = Array.from(
    new Set(
      selectedProblems.flatMap(pt => [
        ...(PROBLEM_SKILL_KEYWORDS[pt] || []),
        ...pt.split('_').filter(w => w.length >= 3)
      ])
    )
  );

  const matchedEquipment = requiredEquipment.filter(eq =>
    matchesTextToken(equipment || [], eq)
  );
  const missingEquipment = requiredEquipment.filter(
    eq => !matchedEquipment.includes(eq)
  );
  const equipmentMatchRatio =
    requiredEquipment.length > 0 ? matchedEquipment.length / requiredEquipment.length : 1;

  const matchedSkills = (skills || []).filter(skill => {
    const s = skill.toLowerCase();
    return skillKeywords.some(kw => s.includes(kw));
  });
  const skillMatchRatio =
    skillKeywords.length > 0 ? Math.min(1, matchedSkills.length / Math.min(3, selectedProblems.length * 2)) : 1;

  const hasRequiredEquipment =
    requiredEquipment.length === 0 || (matchedEquipment.length > 0 && equipmentMatchRatio >= 0.34);
  const isSpecificProblem = selectedProblems.some(pt => pt !== 'other');
  const isProblemCompatible =
    !isSpecificProblem ||
    matchedSkills.length > 0 ||
    (requiredEquipment.length > 0 && equipmentMatchRatio >= 0.5);

  return {
    compatible: hasRequiredEquipment && isProblemCompatible,
    hasRequiredEquipment,
    isProblemCompatible,
    matchedEquipment,
    missingEquipment,
    equipmentMatchRatio,
    matchedSkills,
    skillMatchRatio
  };
}

export async function findMatchingMechanics(params: {
  customerLat: number;
  customerLng: number;
  vehicleType: VehicleCategory;
  problemType: BreakdownProblem;
  problemTypes?: BreakdownProblem[];
  requiredEquipment: string[];
  maxRadiusKm?: number;
  k?: number;
}): Promise<MatchingOutcome> {
  const {
    customerLat,
    customerLng,
    vehicleType,
    problemType,
    problemTypes,
    requiredEquipment,
    maxRadiusKm,
    k = 5
  } = params;

  const custCoordCheck = validateCoordinates(customerLat, customerLng);
  if (!custCoordCheck.valid) {
    return {
      matches: [],
      fallbackApplied: true,
      fallbackReason: custCoordCheck.error || 'Valid customer coordinates are required.',
      suggestions: ['Enable GPS or pin your breakdown location on the map.'],
      counts: {
        totalMechanics: 0,
        onlineMechanics: 0,
        verifiedOnlineMechanics: 0,
        offlineMechanics: 0,
        unverifiedMechanics: 0,
        busyMechanics: 0,
        missingGpsMechanics: 0,
        outsideRadiusMechanics: 0,
        incompatibleMechanics: 0,
        suitableMechanics: 0,
        nearestCandidateKm: null
      }
    };
  }

  const allMechanics = db.getAllMechanics();
  const selectedProblems: BreakdownProblem[] =
    problemTypes && problemTypes.length > 0 ? problemTypes : [problemType || 'other'];

  const skillKeywords = Array.from(
    new Set(
      selectedProblems.flatMap(pt => [
        ...(PROBLEM_SKILL_KEYWORDS[pt] || []),
        ...pt.split('_').filter(w => w.length >= 3)
      ])
    )
  );

  let onlineCount = 0;
  let verifiedOnlineCount = 0;
  let offlineCount = 0;
  let unverifiedCount = 0;
  let busyCount = 0;
  let missingGpsCount = 0;
  let outsideRadiusCount = 0;
  let incompatibleCount = 0;
  let nearestOutsideRadiusKm: number | null = null;

  interface EligibleDraft {
    item: (typeof allMechanics)[number];
    profile: (typeof allMechanics)[number]['profile'];
    est: ReturnType<typeof estimateRoadDistanceAndEta>;
    matchedEquipment: string[];
    missingEquipment: string[];
    equipmentMatchRatio: number;
    matchedSkills: string[];
    skillMatchRatio: number;
    gpsStatus: 'live' | 'stale' | 'disconnected';
  }

  const drafts: EligibleDraft[] = [];

  for (const item of allMechanics) {
    const profile = item.profile;
    if (!profile.isOnline) {
      offlineCount++;
      continue;
    }
    onlineCount++;

    if (!profile.isVerified) {
      unverifiedCount++;
      continue;
    }
    verifiedOnlineCount++;

    // Never allocate a mechanic who is currently busy on an active repair/dispatch
    const activeJob = db.getActiveBookingForMechanic(item.id);
    if (activeJob) {
      busyCount++;
      continue;
    }

    const mechCoordCheck = validateCoordinates(profile.currentLat, profile.currentLng);
    if (!mechCoordCheck.valid) {
      missingGpsCount++;
      continue;
    }

    const est = estimateRoadDistanceAndEta(
      mechCoordCheck.lat!,
      mechCoordCheck.lng!,
      custCoordCheck.lat!,
      custCoordCheck.lng!
    );
    const serviceRadius = maxRadiusKm || profile.serviceRadiusKm || 15;
    if (est.straightLineDistanceKm > serviceRadius) {
      outsideRadiusCount++;
      nearestOutsideRadiusKm =
        nearestOutsideRadiusKm === null
          ? est.straightLineDistanceKm
          : Math.min(nearestOutsideRadiusKm, est.straightLineDistanceKm);
      continue;
    }

    const supportsVehicle = profile.supportedVehicleTypes.includes(vehicleType);
    if (!supportsVehicle) {
      incompatibleCount++;
      continue;
    }

    const compat = evaluateMechanicCompatibility({
      equipment: profile.equipment || [],
      skills: profile.skills || [],
      problemTypes: selectedProblems,
      requiredEquipment
    });

    if (!compat.compatible) {
      incompatibleCount++;
      continue;
    }

    drafts.push({
      item,
      profile,
      est,
      matchedEquipment: compat.matchedEquipment,
      missingEquipment: compat.missingEquipment,
      equipmentMatchRatio: compat.equipmentMatchRatio,
      matchedSkills: compat.matchedSkills,
      skillMatchRatio: compat.skillMatchRatio,
      gpsStatus: getGpsFreshnessStatus(profile.lastLocationUpdatedAt)
    });
  }

  // Normalize distance using a shared scale across all eligible candidates so closer eligible mechanics rank higher
  const maxEligibleRoadKm = Math.max(
    drafts.reduce((max, d) => Math.max(max, d.est.roadDistanceKm), 0),
    maxRadiusKm || 15,
    1
  );

  const suitable: MechanicMatchResult[] = drafts.map(d => {
    const normDist = Math.min(1, d.est.roadDistanceKm / maxEligibleRoadKm);
    const ratingNorm = Math.min(1, (d.profile.rating || 4.0) / 5);
    const expNorm = Math.min(1, (d.profile.experienceYears || 0) / 10);
    const verifiedNorm = d.profile.isVerified ? 1 : 0;

    const knnSquared =
      0.45 * Math.pow(normDist, 2) +
      0.25 * Math.pow(1 - d.equipmentMatchRatio, 2) +
      0.15 * Math.pow(1 - d.skillMatchRatio, 2) +
      0.10 * Math.pow(1 - ratingNorm, 2) +
      0.03 * Math.pow(1 - expNorm, 2) +
      0.02 * Math.pow(1 - verifiedNorm, 2);

    const knnDistance = Math.round(Math.sqrt(knnSquared) * 1000) / 1000;
    const matchingScore = Math.max(0, Math.round((1 - knnDistance) * 1000) / 10);

    return {
      mechanicId: d.item.id,
      name: d.item.name,
      avatar: d.item.avatar,
      workshopName: d.profile.workshopName,
      experienceYears: d.profile.experienceYears,
      rating: d.profile.rating,
      reviewCount: d.profile.reviewCount,
      isVerified: d.profile.isVerified,
      distanceKm: d.est.roadDistanceKm,
      straightLineDistanceKm: d.est.straightLineDistanceKm,
      roadDistanceKm: d.est.roadDistanceKm,
      distanceSource: d.est.distanceSource,
      etaMinutes: d.est.etaMinutes,
      etaSource: d.est.etaSource,
      baseServiceFee: d.profile.baseServiceFee,
      hourlyRate: d.profile.hourlyRate,
      matchingScore,
      knnDistance,
      skills: d.profile.skills,
      equipment: d.profile.equipment,
      supportedVehicleTypes: d.profile.supportedVehicleTypes,
      matchedEquipment: d.matchedEquipment,
      missingEquipment: d.missingEquipment,
      matchedSkills: d.matchedSkills,
      isBusy: false,
      isWithinRadius: true,
      supportsVehicle: true,
      gpsStatus: d.gpsStatus,
      lastLocationUpdatedAt: d.profile.lastLocationUpdatedAt,
      isFallback: false
    };
  });

  suitable.sort((a, b) => {
    const knnDiff = a.knnDistance - b.knnDistance;
    if (Math.abs(knnDiff) >= 0.005) return knnDiff;
    return a.straightLineDistanceKm - b.straightLineDistanceKm;
  });

  let selected: MechanicMatchResult[];
  let fallbackApplied = false;
  let fallbackReason: string | undefined;
  const suggestions: string[] = [];

  if (suitable.length > 0) {
    selected = suitable.slice(0, k);
  } else {
    selected = [];
    fallbackApplied = true;
    if (allMechanics.length === 0) {
      fallbackReason = 'No mechanics are currently registered on the platform.';
    } else if (onlineCount === 0) {
      fallbackReason = 'All registered mechanics are currently offline.';
      suggestions.push('Retry shortly or use Emergency SOS (1033 / 112) for immediate roadside safety.');
    } else if (verifiedOnlineCount === 0 && unverifiedCount > 0) {
      fallbackReason = `No verified mechanics are online (${unverifiedCount} online mechanic(s) awaiting admin verification).`;
      suggestions.push('An administrator must verify newly registered mechanics before they can accept dispatches.');
    } else if (busyCount > 0 && busyCount === verifiedOnlineCount) {
      fallbackReason = 'All verified online mechanics are currently busy on active breakdowns.';
      suggestions.push('Retry in a few minutes or contact Emergency SOS helpline.');
    } else if (outsideRadiusCount > 0 && nearestOutsideRadiusKm !== null) {
      fallbackReason = `No eligible mechanic is within configured service radius (nearest verified online mechanic is ${nearestOutsideRadiusKm} km away).`;
      suggestions.push('Verify your pinned location or use Emergency SOS / highway patrol helplines.');
    } else if (missingGpsCount > 0 && incompatibleCount === 0 && outsideRadiusCount === 0) {
      fallbackReason = 'Online mechanics have not reported valid GPS coordinates yet.';
      suggestions.push('Ask nearby mechanics to enable GPS or try again shortly.');
    } else if (incompatibleCount > 0) {
      fallbackReason = 'No nearby mechanic matches your vehicle type, problem category, and required equipment.';
      suggestions.push('Check your selected vehicle type or problem category and retry.');
    } else {
      fallbackReason = 'No eligible mechanics are currently available near your location.';
      suggestions.push('Verify your GPS coordinates, retry shortly, or trigger Emergency SOS.');
    }
  }

  // Enrich top-K selected mechanics with real routing distance & ETA when routing service is configured
  if ((process.env.ROUTING_API_URL || process.env.OSRM_BASE_URL)?.trim() && selected.length > 0) {
    await Promise.all(
      selected.map(async (m) => {
        const prof = db.getMechanicProfile(m.mechanicId);
        if (!prof || typeof prof.currentLat !== 'number' || typeof prof.currentLng !== 'number') return;
        const route = await calculateRouteAndEta(prof.currentLat, prof.currentLng, custCoordCheck.lat!, custCoordCheck.lng!);
        m.straightLineDistanceKm = route.straightLineDistanceKm;
        m.roadDistanceKm = route.roadDistanceKm;
        m.distanceKm = route.roadDistanceKm;
        m.distanceSource = route.distanceSource;
        m.etaMinutes = route.etaMinutes;
        m.etaSource = route.etaSource;
      })
    );
  }

  return {
    matches: selected,
    fallbackApplied,
    fallbackReason,
    suggestions,
    counts: {
      totalMechanics: allMechanics.length,
      onlineMechanics: onlineCount,
      verifiedOnlineMechanics: verifiedOnlineCount,
      offlineMechanics: offlineCount,
      unverifiedMechanics: unverifiedCount,
      busyMechanics: busyCount,
      missingGpsMechanics: missingGpsCount,
      outsideRadiusMechanics: outsideRadiusCount,
      incompatibleMechanics: incompatibleCount,
      suitableMechanics: suitable.length,
      nearestCandidateKm: nearestOutsideRadiusKm
    }
  };
}
