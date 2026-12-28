import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import {
  Vehicle,
  BreakdownProblem,
  AIDiagnosis,
  MechanicMatchResult,
  VehicleCategory,
  FuelCategory
} from '../../types';
import { MapLeaflet } from '../common/MapLeaflet';
import {
  X,
  MapPin,
  Car,
  AlertTriangle,
  Sparkles,
  UserCheck,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Mic,
  MicOff,
  Upload,
  Clock,
  ShieldCheck,
  DollarSign,
  Wrench,
  Flame,
  BatteryCharging,
  Disc,
  Fuel,
  Cpu,
  Zap,
  ShieldAlert,
  Key,
  Info,
  AlertCircle,
  Trash2,
  Volume2,
  Truck,
  Navigation
} from 'lucide-react';

import { VehicleFormFields, VehicleFormData } from '../common/VehicleFormFields';
import {
  reverseGeocodeCoords,
  forwardGeocodeAddress,
  isValidClientCoordinates,
  formatRelativeTime
} from '../../utils/geo';

interface BreakdownModalProps {
  isOpen: boolean;
  onClose: () => void;
  preselectedProblem?: BreakdownProblem;
  onBookingCreated: (bookingId: string) => void;
}

export const BreakdownModal: React.FC<BreakdownModalProps> = ({
  isOpen,
  onClose,
  preselectedProblem,
  onBookingCreated
}) => {
  const { user, activeLocation, setActiveLocation, detectLocation } = useAuth();

  // Lock body scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  // Wizard Step: 1 (Location) | 2 (Vehicle) | 3 (Problem) | 4 (AI Diagnosis) | 5 (Mechanic Match) | 6 (Confirm)
  const [currentStep, setCurrentStep] = useState(1);

  const hasVerifiedActiveLocation =
    typeof activeLocation.lat === 'number' &&
    typeof activeLocation.lng === 'number' &&
    isValidClientCoordinates(activeLocation.lat, activeLocation.lng) &&
    (activeLocation.isRealGps || activeLocation.locationSource === 'manual_pin' || activeLocation.locationSource === 'geocoded_address');

  // Step 1: Location
  const [locationAddress, setLocationAddress] = useState(
    hasVerifiedActiveLocation ? activeLocation.address : ''
  );
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    hasVerifiedActiveLocation && typeof activeLocation.lat === 'number' && typeof activeLocation.lng === 'number'
      ? { lat: activeLocation.lat, lng: activeLocation.lng }
      : null
  );
  const [locationSource, setLocationSource] = useState<'gps' | 'manual_pin' | 'geocoded_address'>(
    activeLocation.locationSource === 'unverified' ? 'gps' : activeLocation.locationSource
  );
  const [locationVerified, setLocationVerified] = useState<boolean>(hasVerifiedActiveLocation);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [addressDirty, setAddressDirty] = useState(false);
  const [verifiedCoords, setVerifiedCoords] = useState<{ lat: number; lng: number; address: string } | null>(
    hasVerifiedActiveLocation && typeof activeLocation.lat === 'number' && typeof activeLocation.lng === 'number'
      ? { lat: activeLocation.lat, lng: activeLocation.lng, address: activeLocation.address }
      : null
  );

  // Step 2: Vehicle (Starts blank with auto-suggestions)
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [newVehicle, setNewVehicle] = useState<VehicleFormData>({
    type: '',
    make: '',
    model: '',
    year: '',
    regNo: '',
    fuelType: '',
    color: ''
  });

  // Step 3: Problem (Multi-optional & Real Voice Speech Recognition)
  const [problemTypes, setProblemTypes] = useState<BreakdownProblem[]>(
    preselectedProblem ? [preselectedProblem] : []
  );
  const [problemDescription, setProblemDescription] = useState('');
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceRecorded, setVoiceRecorded] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);

  const recognitionRef = React.useRef<any>(null);
  const baseTextRef = React.useRef<string>('');

  // Primary problem helper for single-value compatibility
  const primaryProblemType = problemTypes.length > 0 ? problemTypes[0] : 'other';

  // Step 2: Vehicle load/add error states
  const [vehiclesError, setVehiclesError] = useState<string | null>(null);
  const [vehicleFormError, setVehicleFormError] = useState<string | null>(null);
  const [isAddingVehicle, setIsAddingVehicle] = useState(false);

  // Step 4: AI Diagnosis
  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [diagnosis, setDiagnosis] = useState<AIDiagnosis | null>(null);
  const [diagnosisError, setDiagnosisError] = useState<string | null>(null);

  // Step 5: Mechanic Matching
  const [isMatching, setIsMatching] = useState(false);
  const [matchedMechanics, setMatchedMechanics] = useState<MechanicMatchResult[]>([]);
  const [selectedMechanic, setSelectedMechanic] = useState<MechanicMatchResult | null>(null);
  const [matchFallbackReason, setMatchFallbackReason] = useState<string | null>(null);
  const [matchSuggestions, setMatchSuggestions] = useState<string[]>([]);
  const [matchCounts, setMatchCounts] = useState<any | null>(null);
  const [matchingError, setMatchingError] = useState<string | null>(null);

  // Step 6: Confirmation
  const [isSubmittingBooking, setIsSubmittingBooking] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  // Sync coords if activeLocation changes from real GPS
  useEffect(() => {
    const lat = activeLocation.lat;
    const lng = activeLocation.lng;
    if (typeof lat === 'number' && typeof lng === 'number' && isValidClientCoordinates(lat, lng) && activeLocation.isRealGps) {
      setCoords({ lat, lng });
      setLocationAddress(activeLocation.address);
      setLocationSource('gps');
      setLocationVerified(true);
      setAddressDirty(false);
      setVerifiedCoords({ lat, lng, address: activeLocation.address });
      setLocationError(null);
    }
  }, [activeLocation]);

  // Reset modal wizard & transient error state cleanly whenever opened
  useEffect(() => {
    if (!isOpen) return;
    setCurrentStep(1);
    setLocationError(null);
    setVehiclesError(null);
    setVehicleFormError(null);
    setDiagnosis(null);
    setDiagnosisError(null);
    setMatchedMechanics([]);
    setSelectedMechanic(null);
    setMatchFallbackReason(null);
    setMatchSuggestions([]);
    setMatchCounts(null);
    setMatchingError(null);
    setBookingError(null);
    setAddressDirty(false);
    setProblemTypes(preselectedProblem ? [preselectedProblem] : []);

    const lat = activeLocation.lat;
    const lng = activeLocation.lng;
    const verified =
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      isValidClientCoordinates(lat, lng) &&
      (activeLocation.isRealGps || activeLocation.locationSource === 'manual_pin' || activeLocation.locationSource === 'geocoded_address');

    if (verified && typeof lat === 'number' && typeof lng === 'number') {
      setCoords({ lat, lng });
      setLocationAddress(activeLocation.address);
      setLocationSource(activeLocation.locationSource === 'unverified' ? 'gps' : activeLocation.locationSource);
      setLocationVerified(true);
      setVerifiedCoords({ lat, lng, address: activeLocation.address });
    } else {
      setCoords(null);
      setLocationAddress('');
      setLocationSource('gps');
      setLocationVerified(false);
      setVerifiedCoords(null);
    }
  }, [isOpen]);

  // Clean up speech recognition on modal close or unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (e) {
          // ignore
        }
      }
    };
  }, []);

  // Load customer's vehicles
  const loadVehicles = async () => {
    if (!user) return;
    setVehiclesError(null);
    try {
      const res = await api.getVehicles(user.id);
      setVehicles(res.vehicles || []);
      if (res.vehicles && res.vehicles.length > 0 && !selectedVehicleId) {
        setSelectedVehicleId(res.vehicles[0].id);
      }
    } catch (err: any) {
      setVehiclesError(err?.message || 'Unable to load your saved vehicles.');
    }
  };

  useEffect(() => {
    if (user && isOpen) {
      loadVehicles();
    }
    if (preselectedProblem) {
      setProblemTypes(prev => prev.includes(preselectedProblem) ? prev : [preselectedProblem, ...prev.filter(p => p !== preselectedProblem)]);
    }
  }, [user, isOpen, preselectedProblem]);

  if (!isOpen) return null;

  const handleLookupAddress = async () => {
    if (!locationAddress.trim()) {
      setLocationError('Please enter a street, landmark, or area name to locate on the map.');
      return;
    }
    setIsGeocoding(true);
    setLocationError(null);
    const result = await forwardGeocodeAddress(locationAddress);
    setIsGeocoding(false);
    if (!result) {
      setLocationError('Could not find that address on the map. Please click directly on the map to pin your exact spot.');
      return;
    }
    setCoords({ lat: result.lat, lng: result.lng });
    setLocationAddress(result.displayName);
    setLocationSource('geocoded_address');
    setLocationVerified(true);
    setAddressDirty(false);
    setVerifiedCoords({ lat: result.lat, lng: result.lng, address: result.displayName });
    setActiveLocation({
      lat: result.lat,
      lng: result.lng,
      address: result.displayName,
      isRealGps: false,
      locationSource: 'geocoded_address',
      timestamp: Date.now()
    });
  };

  const handleMapPinSelect = async (lat: number, lng: number) => {
    if (!isValidClientCoordinates(lat, lng)) {
      setLocationError('Selected map coordinates are invalid.');
      return;
    }
    setLocationError(null);
    setCoords({ lat, lng });
    setLocationSource('manual_pin');
    setLocationVerified(true);
    setAddressDirty(false);
    setIsGeocoding(true);
    const resolvedAddr = await reverseGeocodeCoords(lat, lng);
    setIsGeocoding(false);
    setLocationAddress(resolvedAddr);
    setVerifiedCoords({ lat, lng, address: resolvedAddr });
    setActiveLocation({
      lat,
      lng,
      address: resolvedAddr,
      isRealGps: false,
      locationSource: 'manual_pin',
      timestamp: Date.now()
    });
  };

  const handleNextToVehicle = () => {
    if (isGeocoding) {
      setLocationError('Still resolving map coordinates. Please wait a moment.');
      return;
    }
    if (addressDirty) {
      setLocationError('You modified the address text. Click "Find on Map" or select a pin on the map to confirm the updated location before proceeding.');
      return;
    }
    if (!coords || !isValidClientCoordinates(coords.lat, coords.lng)) {
      setLocationError('Valid GPS coordinates are required. Enable GPS, search an address, or click on the map to pin.');
      return;
    }
    if (!locationVerified) {
      setLocationError('GPS is unavailable or denied. Please click directly on the map or use "Find on Map" to confirm your breakdown location.');
      return;
    }
    if (!locationAddress.trim()) {
      setLocationError('Please provide or confirm the location address.');
      return;
    }
    setLocationError(null);
    setCurrentStep(2);
  };

  const handleAddNewVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAddingVehicle || !user || !newVehicle.type || !newVehicle.make || !newVehicle.model || !newVehicle.regNo) return;
    setIsAddingVehicle(true);
    setVehicleFormError(null);
    try {
      const res = await api.addVehicle({
        type: newVehicle.type as VehicleCategory,
        make: newVehicle.make,
        model: newVehicle.model,
        year: newVehicle.year || new Date().getFullYear(),
        regNo: newVehicle.regNo.toUpperCase(),
        fuelType: (newVehicle.fuelType || 'petrol') as FuelCategory,
        color: newVehicle.color || 'White',
        customerId: user.id
      });
      setVehicles(prev => [...prev, res.vehicle]);
      setSelectedVehicleId(res.vehicle.id);
      setNewVehicle({
        type: '',
        make: '',
        model: '',
        year: '',
        regNo: '',
        fuelType: '',
        color: 'White'
      });
      setShowAddVehicle(false);
    } catch (err: any) {
      setVehicleFormError(err?.message || 'Failed to save vehicle. Please retry.');
    } finally {
      setIsAddingVehicle(false);
    }
  };

  // Toggle problem type in multi-selection
  const toggleProblemType = (id: BreakdownProblem) => {
    setProblemTypes(prev => {
      if (prev.includes(id)) {
        // Deselect if already selected (allow selecting other or empty)
        return prev.filter(p => p !== id);
      } else {
        // Multi-select: Add to selection
        return [...prev, id];
      }
    });
  };

  // Voice speech-to-text recognition with Web Speech API & fallback
  const handleVoiceToggle = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (isRecordingVoice) {
      // Stop recording
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (err) {
          console.error('Error stopping recognition:', err);
        }
      }
      setIsRecordingVoice(false);
      return;
    }

    if (!SpeechRecognition) {
      setVoiceError('Speech recognition is not supported in this browser. You can type directly or use Chrome/Edge.');
      // Optional fallback demo text to assist user if microphone is completely unsupported
      if (!problemDescription) {
        setProblemDescription("The vehicle won't crank or start, rapid clicking sound and smoke from under the hood.");
        setVoiceRecorded(true);
      }
      return;
    }

    setVoiceError(null);
    baseTextRef.current = problemDescription ? problemDescription.trim() + ' ' : '';

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = navigator.language || 'en-IN';

      recognition.onstart = () => {
        setIsRecordingVoice(true);
        setVoiceError(null);
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let final = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const item = event.results[i];
          if (item.isFinal) {
            final += item[0].transcript + ' ';
          } else {
            interim += item[0].transcript;
          }
        }

        const combined = ((baseTextRef.current || '') + final + interim).trim();
        if (combined) {
          setProblemDescription(combined);
          setVoiceRecorded(true);
        }
      };

      recognition.onerror = (event: any) => {
        console.warn('Speech recognition error:', event.error);
        if (event.error === 'not-allowed' || event.error === 'permission-denied') {
          setVoiceError('Microphone permission was denied. Please allow microphone access in your browser.');
        } else if (event.error === 'network') {
          setVoiceError('Network error connecting to speech recognition service.');
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setVoiceError(`Voice input error: ${event.error}`);
        }
        setIsRecordingVoice(false);
      };

      recognition.onend = () => {
        setIsRecordingVoice(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err: any) {
      console.error('Failed to start speech recognition:', err);
      setVoiceError(err?.message || 'Could not access microphone.');
      setIsRecordingVoice(false);
    }
  };

  const handlePhotoUploadMock = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setUploadedPhotoUrl(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  // Run AI Diagnosis with multi-problem support
  const handleRunDiagnosis = async () => {
    if (isDiagnosing) return;
    const chosenVehicle = vehicles.find(v => v.id === selectedVehicleId) || {
      type: 'car' as VehicleCategory,
      make: 'Vehicle',
      model: 'Model'
    };

    setIsDiagnosing(true);
    setDiagnosisError(null);
    setCurrentStep(4);

    const activeProblems = problemTypes.length > 0 ? problemTypes : ['other' as BreakdownProblem];

    try {
      const res = await api.diagnose({
        problemType: activeProblems[0],
        problemTypes: activeProblems,
        description: problemDescription,
        vehicleType: chosenVehicle.type,
        vehicleMake: chosenVehicle.make,
        vehicleModel: chosenVehicle.model,
        imageDataUri: uploadedPhotoUrl || undefined
      });
      setDiagnosis(res.diagnosis);
    } catch (err: any) {
      setDiagnosisError(err?.message || 'Unable to run AI breakdown diagnosis. Please check your connection and retry.');
    } finally {
      setIsDiagnosing(false);
    }
  };

  // Run Matching
  const handleFindMechanics = async () => {
    if (isMatching || !diagnosis) return;
    if (!coords || !isValidClientCoordinates(coords.lat, coords.lng)) {
      setMatchingError('Confirmed breakdown coordinates are missing. Go back to Step 1 and enable GPS or click the map to pin.');
      setCurrentStep(5);
      return;
    }
    setIsMatching(true);
    setMatchingError(null);
    setCurrentStep(5);

    const chosenVehicle = vehicles.find(v => v.id === selectedVehicleId);
    const activeProblems = diagnosis.problemTypes || (problemTypes.length > 0 ? problemTypes : [diagnosis.problemType]);

    try {
      const res = await api.matchMechanics({
        customerLat: coords.lat,
        customerLng: coords.lng,
        vehicleType: chosenVehicle?.type || 'car',
        problemType: diagnosis.problemType,
        problemTypes: activeProblems,
        requiredEquipment: diagnosis.requiredEquipment
      });
      setMatchedMechanics(res.matches || []);
      setMatchFallbackReason(res.fallbackApplied ? (res.fallbackReason || 'Fallback matching applied') : null);
      setMatchSuggestions(res.suggestions || []);
      setMatchCounts(res.counts || null);
      if (res.matches && res.matches.length > 0) {
        setSelectedMechanic(res.matches[0]);
      } else {
        setSelectedMechanic(null);
      }
    } catch (err: any) {
      setMatchingError(err?.message || 'Could not search nearby mechanics due to a network or server error.');
    } finally {
      setIsMatching(false);
    }
  };

  // Submit Final Booking
  const handleConfirmBooking = async (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (isSubmittingBooking) return;
    setBookingError(null);

    if (addressDirty) {
      setBookingError('Your breakdown address was edited without map confirmation. Please go back to Step 1 and confirm on the map.');
      return;
    }

    // Resolve vehicle ID
    let resolvedVehicleId = selectedVehicleId;
    if (!resolvedVehicleId && vehicles.length > 0) {
      resolvedVehicleId = vehicles[0].id;
      setSelectedVehicleId(resolvedVehicleId);
    }

    // Resolve mechanic
    let resolvedMechanic = selectedMechanic;
    if (!resolvedMechanic && matchedMechanics.length > 0) {
      resolvedMechanic = matchedMechanics[0];
      setSelectedMechanic(resolvedMechanic);
    }

    if (!user) {
      setBookingError('You must be signed in to submit a roadside request.');
      return;
    }

    if (!coords || !isValidClientCoordinates(coords.lat, coords.lng)) {
      setBookingError('Valid breakdown coordinates are required. Please go back to Step 1 and confirm your location on the map.');
      return;
    }

    if (!resolvedMechanic || matchedMechanics.length === 0) {
      setBookingError('No eligible mechanic is selected. Please go back to Step 5 and retry mechanic search.');
      return;
    }

    setIsSubmittingBooking(true);
    try {
      const activeProblems = diagnosis?.problemTypes || (problemTypes.length > 0 ? problemTypes : [primaryProblemType]);

      const res = await api.createBooking({
        customerId: user.id,
        mechanicId: resolvedMechanic.mechanicId,
        vehicleId: resolvedVehicleId || 'veh-default',
        problemType: diagnosis?.problemType || primaryProblemType,
        problemTypes: activeProblems,
        problemDescription: problemDescription || diagnosis?.problemTitle || 'Emergency roadside breakdown assistance requested',
        customerLat: coords.lat,
        customerLng: coords.lng,
        customerAddress: locationAddress || 'Current Roadside Location',
        verifiedLat: verifiedCoords?.lat,
        verifiedLng: verifiedCoords?.lng,
        locationAccuracyMeters: locationSource === 'gps' ? activeLocation.accuracy : undefined,
        locationSource,
        locationUpdatedAt: activeLocation.timestamp ? new Date(activeLocation.timestamp).toISOString() : new Date().toISOString(),
        mediaUrls: uploadedPhotoUrl ? [uploadedPhotoUrl] : [],
        aiDiagnosis: diagnosis || undefined
      });

      if (res && res.booking && res.booking.id) {
        onBookingCreated(res.booking.id);
        onClose();
      } else {
        throw new Error('Booking could not be created by the server.');
      }
    } catch (err: any) {
      console.error('[BreakdownModal] Confirm booking failed:', err);
      setBookingError(err.message || 'Could not dispatch roadside booking. Please check server connection.');
    } finally {
      setIsSubmittingBooking(false);
    }
  };

  if (!isOpen) return null;

  const chosenVehicle = vehicles.find(v => v.id === selectedVehicleId);

  return (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-6 bg-[#080D1C]/85 backdrop-blur-md overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-[#111A2E] border border-[#1E2C48] rounded-3xl shadow-2xl overflow-hidden my-auto flex flex-col max-h-[92vh]">
        {/* Header with Step indicator */}
        <div className="p-4 sm:p-5 border-b border-[#1E2C48] bg-[#080D1C]/90 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#FFB51B]/15 border border-[#FFB51B]/30 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5 text-[#FFB51B]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#F1F5F9] font-heading">
                Roadside Assistance Request
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                Step {currentStep} of 6: {
                  currentStep === 1 ? 'Location Detection' :
                  currentStep === 2 ? 'Select Vehicle' :
                  currentStep === 3 ? 'Problem Description' :
                  currentStep === 4 ? 'AI Diagnostics & Equipment' :
                  currentStep === 5 ? 'Select Verified Mechanic' : 'Final Booking Confirmation'
                }
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1E2C48] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="w-full bg-[#080D1C] h-1.5">
          <div
            className="bg-[#FFB51B] h-1.5 transition-all duration-300"
            style={{ width: `${(currentStep / 6) * 100}%` }}
          />
        </div>

        {/* Body content */}
        <div className="p-5 sm:p-7 overflow-y-auto space-y-6 flex-1">
          {/* STEP 1: LOCATION */}
          {currentStep === 1 && (
            <div className="space-y-4 animate-in fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-amber-400" />
                    Where are you currently stranded?
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    GPS detected coordinates are used for rapid dispatch. If GPS is off, search an address or click on the map to pin.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={detectLocation}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-semibold self-start sm:self-auto transition-colors"
                >
                  {activeLocation.status === 'detecting' ? 'Detecting GPS...' : 'Refresh GPS'}
                </button>
              </div>

              {/* GPS Telemetry Status Bar */}
              <div className="flex flex-wrap items-center gap-2 text-[11px] bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2">
                <span className={`px-2 py-0.5 rounded font-bold uppercase ${
                  locationSource === 'gps' && activeLocation.isRealGps
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : locationVerified
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                    : 'bg-red-500/20 text-red-300 border border-red-500/30'
                }`}>
                  {locationSource === 'gps' && activeLocation.isRealGps
                    ? 'Live GPS'
                    : locationSource === 'manual_pin' && locationVerified
                    ? 'Manual Map Pin'
                    : locationSource === 'geocoded_address' && locationVerified
                    ? 'Address Geocoded'
                    : 'GPS Unavailable'}
                </span>
                <span className="font-mono text-slate-300">
                  {coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'Coordinates not set — enable GPS or click map to pin'}
                </span>
                {locationSource === 'gps' && activeLocation.accuracy !== undefined && (
                  <span className={`font-mono px-1.5 py-0.5 rounded ${
                    activeLocation.accuracy > 150
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                  }`}>
                    Accuracy ±{Math.round(activeLocation.accuracy)}m
                    {activeLocation.accuracy > 150 ? ' (Low — verify pin)' : ''}
                  </span>
                )}
                {activeLocation.timestamp && (
                  <span className="text-slate-400 ml-auto">
                    Updated: {formatRelativeTime(activeLocation.timestamp)}
                  </span>
                )}
              </div>

              {(activeLocation.status === 'denied' || activeLocation.status === 'unavailable') && !locationVerified && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      {activeLocation.errorMsg || 'GPS is unavailable.'} Enter an address and click <strong>Find on Map</strong>, or click directly on the map below to pin your breakdown location.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={detectLocation}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0 self-start sm:self-auto"
                  >
                    Retry GPS
                  </button>
                </div>
              )}

              {/* Address input with manual forward geocoding */}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={locationAddress}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setLocationAddress(nextVal);
                    const matchesConfirmed =
                      Boolean(verifiedCoords) &&
                      Boolean(coords) &&
                      nextVal.trim() === verifiedCoords!.address.trim() &&
                      coords!.lat === verifiedCoords!.lat &&
                      coords!.lng === verifiedCoords!.lng;
                    setAddressDirty(!matchesConfirmed);
                    setLocationError(null);
                  }}
                  placeholder="Enter current roadside location or landmark..."
                  className="flex-1 px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={isGeocoding}
                  onClick={handleLookupAddress}
                  className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-amber-300 border border-slate-700 text-xs font-bold whitespace-nowrap transition-colors"
                >
                  {isGeocoding ? 'Locating...' : 'Find on Map'}
                </button>
              </div>

              {addressDirty && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/40 text-[11px] text-amber-300 flex items-center justify-between gap-2">
                  <span>Address text was edited — click <strong>Find on Map</strong> or tap a pin on the map to confirm coordinates match before continuing.</span>
                </div>
              )}

              {locationError && (
                <div className="p-3 rounded-xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{locationError}</span>
                </div>
              )}

              {/* Leaflet map with customer marker */}
              <MapLeaflet
                center={coords ? [coords.lat, coords.lng] : [20.5937, 78.9629]}
                zoom={coords ? 14 : 5}
                customerPoint={coords ? {
                  lat: coords.lat,
                  lng: coords.lng,
                  title: 'Breakdown Site',
                  subtitle: locationAddress || 'Selected Location',
                  type: 'customer'
                } : undefined}
                onLocationSelect={handleMapPinSelect}
                height="320px"
              />

              <div className="flex items-center justify-between pt-3 border-t border-slate-800">
                <div className="flex items-center gap-2">
                  <button
                    onClick={onClose}
                    className="px-4 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-semibold"
                  >
                    Cancel Request
                  </button>
                  {coords && (
                    <a
                      href={`https://www.google.com/maps?q=${coords.lat},${coords.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-400 border border-amber-500/30 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <MapPin className="w-3.5 h-3.5 text-red-400" />
                      <span>Open in Google Maps ↗</span>
                    </a>
                  )}
                </div>

                <button
                  type="button"
                  disabled={addressDirty || isGeocoding || !locationVerified || !coords}
                  onClick={handleNextToVehicle}
                  className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-bold text-xs flex items-center gap-2 transition-all shadow-lg shadow-amber-500/20"
                >
                  <span>Confirm Location & Select Vehicle</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: VEHICLE SELECTION */}
          {currentStep === 2 && (
            <div className="space-y-5 animate-in fade-in">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Car className="w-4 h-4 text-amber-400" />
                    Which vehicle needs assistance?
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Select your registered vehicle or add the vehicle details below.
                  </p>
                </div>
                <button
                  onClick={() => setShowAddVehicle(!showAddVehicle)}
                  className="text-xs text-amber-400 hover:text-amber-300 font-semibold"
                >
                  {showAddVehicle ? 'Cancel' : '+ Add New Vehicle'}
                </button>
              </div>

              {vehiclesError && (
                <div className="p-3 rounded-xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-2">
                  <span>{vehiclesError}</span>
                  <button
                    type="button"
                    onClick={loadVehicles}
                    className="px-3 py-1 rounded bg-red-500 text-white font-bold text-[11px]"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Existing vehicles cards */}
              {!showAddVehicle && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {vehicles.map((v) => (
                    <div
                      key={v.id}
                      onClick={() => setSelectedVehicleId(v.id)}
                      className={`p-4 rounded-2xl cursor-pointer border text-left transition-all ${
                        selectedVehicleId === v.id
                          ? 'bg-amber-500/15 border-amber-500 text-amber-300 shadow-md'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                          {v.type}
                        </span>
                        {selectedVehicleId === v.id && (
                          <CheckCircle2 className="w-4 h-4 text-amber-400" />
                        )}
                      </div>
                      <h4 className="font-bold text-white text-base mt-2">
                        {v.make} {v.model}
                      </h4>
                      <div className="text-xs text-slate-400 font-mono mt-1">
                        {v.regNo} • {v.fuelType.toUpperCase()} ({v.year})
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Add New Vehicle Form */}
              {showAddVehicle && (
                <form onSubmit={handleAddNewVehicle} className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase text-amber-400">Add Vehicle Details</h4>
                    <span className="text-[11px] text-slate-500">Auto-suggestions enabled</span>
                  </div>

                  <VehicleFormFields
                    data={newVehicle}
                    onChange={setNewVehicle}
                    compact={true}
                  />

                  {vehicleFormError && (
                    <div className="p-3 rounded-xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-2">
                      <span>{vehicleFormError}</span>
                    </div>
                  )}

                  <div className="flex justify-end pt-2">
                    <button
                      type="submit"
                      disabled={isAddingVehicle || !newVehicle.type || !newVehicle.make || !newVehicle.model || !newVehicle.regNo}
                      className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-bold text-xs transition-colors shadow-lg shadow-amber-500/20"
                    >
                      {isAddingVehicle ? 'Saving Vehicle...' : 'Save & Select Vehicle'}
                    </button>
                  </div>
                </form>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-slate-800">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentStep(1)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-semibold"
                  >
                    Cancel
                  </button>
                </div>

                <button
                  disabled={!selectedVehicleId}
                  onClick={() => setCurrentStep(3)}
                  className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-2 transition-all shadow-lg shadow-amber-500/20"
                >
                  <span>Continue to Problem Details</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: PROBLEM DETAILS */}
          {currentStep === 3 && (
            <div className="space-y-5 animate-in fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    What happened to your vehicle?
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Select all issues that apply (multi-select), describe the symptoms, or record a live voice note.
                  </p>
                </div>
                {problemTypes.length > 0 && (
                  <span className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold self-start sm:self-auto flex items-center gap-1.5 shadow-sm">
                    <CheckCircle2 className="w-3.5 h-3.5 text-amber-400" />
                    <span>{problemTypes.length} {problemTypes.length === 1 ? 'Issue' : 'Issues'} Selected</span>
                  </span>
                )}
              </div>

              {/* Multi-optional Problem category pills */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {[
                  { id: 'flat_tyre', label: 'Puncture / Tyre', icon: Disc },
                  { id: 'battery_dead', label: 'Battery Assistance', icon: BatteryCharging },
                  { id: 'engine_problem', label: 'Engine Trouble', icon: Cpu },
                  { id: 'fuel_problem', label: 'Fuel Assistance', icon: Fuel },
                  { id: 'towing', label: 'Towing Assistance', icon: Truck },
                  { id: 'vehicle_wont_start', label: "Won't Start", icon: Car },
                  { id: 'brake_problem', label: 'Brake Problem', icon: AlertTriangle },
                  { id: 'overheating', label: 'Overheating', icon: Flame },
                  { id: 'electrical_problem', label: 'Electrical/Fuse', icon: Zap },
                  { id: 'accident_damage', label: 'Accident / Body', icon: ShieldAlert },
                  { id: 'key_lock_problem', label: 'Key / Lockout', icon: Key },
                  { id: 'other', label: 'Other Issue', icon: Wrench },
                ].map((item) => {
                  const Icon = item.icon;
                  const isSelected = problemTypes.includes(item.id as BreakdownProblem);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleProblemType(item.id as BreakdownProblem)}
                      className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-all cursor-pointer select-none text-left ${
                        isSelected
                          ? 'bg-amber-500/20 border-amber-400 text-amber-300 shadow-md shadow-amber-500/10 ring-1 ring-amber-400/60 font-bold'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-amber-400' : 'text-slate-400'}`} />
                        <span className="truncate">{item.label}</span>
                      </div>
                      <div className="shrink-0">
                        {isSelected ? (
                          <div className="w-4 h-4 rounded-full bg-amber-500 flex items-center justify-center">
                            <CheckCircle2 className="w-3.5 h-3.5 text-slate-950 stroke-[3]" />
                          </div>
                        ) : (
                          <div className="w-4 h-4 rounded-full border border-slate-700 hover:border-slate-500" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Text Description with Live Voice indicators */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <span>Describe what you see or hear:</span>
                    {isRecordingVoice && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/20 border border-red-500/40 text-[10px] text-red-400 font-bold animate-pulse">
                        <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-ping" />
                        Live Recording...
                      </span>
                    )}
                  </label>
                  {problemDescription && (
                    <button
                      type="button"
                      onClick={() => {
                        setProblemDescription('');
                        setVoiceRecorded(false);
                      }}
                      className="text-[11px] text-slate-400 hover:text-red-400 flex items-center gap-1 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  rows={3}
                  value={problemDescription}
                  onChange={(e) => setProblemDescription(e.target.value)}
                  placeholder="e.g. Engine suddenly sputtered and died, smelling smoke, rapid clicking on start, or flat tyre on passenger side..."
                  className={`w-full px-4 py-2.5 rounded-xl bg-slate-950 border text-sm text-white focus:outline-none transition-colors ${
                    isRecordingVoice
                      ? 'border-red-500 ring-1 ring-red-500/30'
                      : 'border-slate-700 focus:border-amber-400'
                  }`}
                />
              </div>

              {/* Voice & Photo Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {/* Real-time Voice recording button */}
                <div className={`p-3 rounded-xl border flex flex-col justify-between transition-all ${
                  isRecordingVoice
                    ? 'bg-red-950/30 border-red-500/60 ring-1 ring-red-500/30 shadow-lg shadow-red-500/10'
                    : voiceRecorded
                    ? 'bg-emerald-950/20 border-emerald-500/40'
                    : 'bg-slate-950/60 border-slate-800'
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleVoiceToggle}
                        title={isRecordingVoice ? 'Click to stop speaking' : 'Click to start voice recording'}
                        className={`p-2.5 rounded-full transition-all cursor-pointer ${
                          isRecordingVoice
                            ? 'bg-red-500 text-white shadow-lg shadow-red-500/50 animate-bounce-subtle'
                            : voiceRecorded
                            ? 'bg-emerald-500 text-slate-950 font-bold hover:bg-emerald-400'
                            : 'bg-slate-800 text-slate-300 hover:text-white hover:bg-amber-500 hover:text-slate-950'
                        }`}
                      >
                        {isRecordingVoice ? <Mic className="w-4 h-4 animate-pulse" /> : voiceRecorded ? <CheckCircle2 className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                      </button>
                      <div>
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          <span>{isRecordingVoice ? 'Listening to voice...' : voiceRecorded ? 'Voice Note Transcribed' : 'Voice Description'}</span>
                          {isRecordingVoice && (
                            <div className="flex items-center gap-0.5">
                              <span className="w-1 h-3 bg-red-400 rounded animate-pulse" />
                              <span className="w-1 h-4 bg-red-500 rounded animate-pulse delay-75" />
                              <span className="w-1 h-2 bg-red-400 rounded animate-pulse delay-150" />
                            </div>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {isRecordingVoice ? 'Speak now into microphone (tap again when done)' : voiceRecorded ? 'Tap mic to speak additional details' : 'Tap mic to speak your vehicle problem'}
                        </div>
                      </div>
                    </div>

                    {isRecordingVoice && (
                      <button
                        type="button"
                        onClick={handleVoiceToggle}
                        className="px-2.5 py-1 rounded-lg bg-red-500 hover:bg-red-400 text-white font-bold text-[11px] shrink-0 transition-colors"
                      >
                        Stop
                      </button>
                    )}
                  </div>

                  {voiceError && (
                    <div className="mt-2.5 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] flex items-start justify-between gap-1.5">
                      <div className="flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>{voiceError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setVoiceError(null)}
                        className="text-amber-400 hover:text-amber-200 text-xs font-bold px-1"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>

                {/* Photo Upload */}
                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                  <label className="flex items-center gap-2.5 cursor-pointer w-full">
                    <div className="p-2.5 rounded-full bg-slate-800 text-slate-300 hover:text-white">
                      <Upload className="w-4 h-4" />
                    </div>
                    <div className="flex-1 truncate">
                      <div className="text-xs font-bold text-white">
                        {uploadedPhotoUrl ? 'Photo Attached' : 'Upload Breakdown Photo'}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {uploadedPhotoUrl ? 'Click to replace breakdown photo' : 'Damage, tyre, or engine bay image'}
                      </div>
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoUploadMock}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {uploadedPhotoUrl && (
                <div className="relative w-32 h-24 rounded-xl overflow-hidden border border-amber-500/40">
                  <img src={uploadedPhotoUrl} alt="Breakdown" className="w-full h-full object-cover" />
                  <button
                    onClick={() => setUploadedPhotoUrl(null)}
                    className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white hover:bg-black"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-slate-800">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentStep(2)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-semibold"
                  >
                    Cancel
                  </button>
                </div>

                <button
                  disabled={problemTypes.length === 0}
                  onClick={handleRunDiagnosis}
                  className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-lg shadow-amber-500/25 transition-transform hover:scale-[1.01]"
                >
                  <Sparkles className="w-4 h-4 text-slate-950" />
                  <span>Analyze with Roadfix AI ({problemTypes.length})</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: AI DIAGNOSIS & EQUIPMENT CHECKLIST */}
          {currentStep === 4 && (
            <div className="space-y-5 animate-in fade-in">
              {isDiagnosing ? (
                <div className="py-16 text-center space-y-3">
                  <div className="w-12 h-12 rounded-full border-4 border-amber-500 border-t-transparent animate-spin mx-auto" />
                  <h3 className="text-base font-bold text-white">
                    Analyzing breakdown symptoms...
                  </h3>
                  <p className="text-xs text-slate-400">
                    Evaluating failure modes, estimating repair costs, and compiling equipment checklist.
                  </p>
                </div>
              ) : diagnosisError ? (
                <div className="space-y-4">
                  <div className="p-5 rounded-2xl bg-red-950/60 border border-red-500/50 text-red-200 text-xs space-y-3">
                    <div className="flex items-center gap-2 font-bold text-sm text-red-300">
                      <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
                      <span>AI Diagnosis Request Failed</span>
                    </div>
                    <p>{diagnosisError}</p>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleRunDiagnosis}
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
                      >
                        Retry Diagnosis
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurrentStep(3)}
                        className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs"
                      >
                        Back to Details
                      </button>
                    </div>
                  </div>
                </div>
              ) : diagnosis ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold uppercase px-2 py-0.5 rounded bg-amber-500 text-slate-950">
                          AI Assessment
                        </span>
                        <span className={`text-xs px-2 py-0.5 rounded font-bold uppercase ${
                          diagnosis.severity === 'critical' ? 'bg-red-500/20 text-red-400 border border-red-500/30' :
                          diagnosis.severity === 'high' ? 'bg-orange-500/20 text-orange-400 border border-orange-500/30' :
                          'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30'
                        }`}>
                          Severity: {diagnosis.severity}
                        </span>
                      </div>
                      <h3 className="text-lg font-extrabold text-white mt-2">
                        {diagnosis.problemTitle}
                      </h3>
                      <p className="text-xs text-slate-300 mt-1">
                        <strong>Recommended Service:</strong> {diagnosis.recommendedService}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-slate-400 uppercase tracking-wider">Estimated Cost</div>
                      <div className="text-lg font-black text-amber-400">
                        ₹{diagnosis.estimatedCost.totalMin} - ₹{diagnosis.estimatedCost.totalMax}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Est. Time: ~{diagnosis.estimatedTimeMinutes} mins
                      </div>
                    </div>
                  </div>

                  {/* Section 5: Smart Equipment Checklist */}
                  <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2.5">
                    <div className="flex items-center gap-2">
                      <Wrench className="w-4 h-4 text-amber-400" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                        Required Equipment Checklist (Pre-dispatched to Mechanic)
                      </h4>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {diagnosis.requiredEquipment.map((eq, i) => (
                        <span
                          key={i}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-amber-300 font-medium flex items-center gap-1.5"
                        >
                          <CheckCircle2 className="w-3 h-3 text-amber-400" />
                          {eq}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Possible causes & safe checks */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1.5">
                      <h5 className="font-bold text-slate-300">Possible Causes:</h5>
                      <ul className="space-y-1 list-disc list-inside text-slate-400">
                        {diagnosis.possibleCauses.slice(0, 3).map((cause, idx) => (
                          <li key={idx}>{cause}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1.5">
                      <h5 className="font-bold text-emerald-400">Safe Roadside Actions:</h5>
                      <ul className="space-y-1 list-disc list-inside text-slate-400">
                        {diagnosis.safeChecks.slice(0, 3).map((check, idx) => (
                          <li key={idx}>{check}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {diagnosis.safetyWarning && (
                    <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-red-300 text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                      <span>{diagnosis.safetyWarning}</span>
                    </div>
                  )}

                  <div className="text-[11px] text-slate-400 italic flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>{diagnosis.disclaimer}</span>
                  </div>

                  <div className="flex items-center justify-between pt-4 border-t border-slate-800">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setCurrentStep(3)}
                        className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        Back
                      </button>
                      <button
                        onClick={onClose}
                        className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    </div>

                    <button
                      onClick={handleFindMechanics}
                      className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-lg shadow-amber-500/20"
                    >
                      <span>Find Suitable Nearby Mechanics</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* STEP 5: MECHANIC MATCHING & COMPARISON */}
          {currentStep === 5 && (
            <div className="space-y-5 animate-in fade-in">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-amber-400" />
                  Available Nearby Mechanics
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Ranked by proximity, equipment match, rating, and verified credentials.
                </p>
              </div>

              {isMatching ? (
                <div className="py-10 flex flex-col items-center justify-center space-y-5 animate-in fade-in">
                  <div className="radar-sweep-viewport">
                    <div className="radar-sweep-ray" />
                    <div className="radar-sonar-wave-1" />
                    <div className="radar-sonar-wave-2" />
                    <div className="relative z-10 w-10 h-10 rounded-full bg-slate-950 border border-amber-400 flex items-center justify-center shadow-lg">
                      <Navigation className="w-5 h-5 text-amber-400 animate-pulse" />
                    </div>
                  </div>
                  <div className="text-center space-y-1">
                    <h3 className="text-base font-extrabold text-white">
                      Scanning Sector for Qualified Technicians...
                    </h3>
                    <p className="text-xs text-slate-400 max-w-sm">
                      Matching real-time GPS proximity, equipment readiness, and certified ratings within your area.
                    </p>
                  </div>
                  {/* Telematics Skeleton Loaders */}
                  <div className="w-full space-y-2.5 pt-2 max-w-lg">
                    {[1, 2, 3].map((n) => (
                      <div key={n} className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-xl auto-skeleton shrink-0" />
                          <div className="space-y-2">
                            <div className="w-32 h-3.5 auto-skeleton" />
                            <div className="w-24 h-2.5 auto-skeleton" />
                          </div>
                        </div>
                        <div className="w-16 h-7 auto-skeleton" />
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                  {matchFallbackReason && (
                    <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs space-y-1">
                      <div className="font-bold flex items-center gap-1.5 text-amber-300">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{matchFallbackReason}</span>
                      </div>
                      {matchSuggestions.length > 0 && (
                        <ul className="list-disc list-inside text-[11px] text-amber-100/90 space-y-0.5">
                          {matchSuggestions.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {matchingError ? (
                    <div className="p-5 rounded-2xl bg-red-950/60 border border-red-500/50 text-red-200 text-xs space-y-3">
                      <div className="flex items-center gap-2 font-bold text-sm text-red-300">
                        <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
                        <span>Mechanic Search Failed</span>
                      </div>
                      <p>{matchingError}</p>
                      <button
                        type="button"
                        onClick={handleFindMechanics}
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
                      >
                        Retry Mechanic Search
                      </button>
                    </div>
                  ) : matchedMechanics.length === 0 ? (
                    <div className="p-6 text-center text-slate-400 text-xs space-y-3 bg-slate-950/60 rounded-2xl border border-slate-800">
                      <p className="font-bold text-slate-200 text-sm">
                        {matchFallbackReason || 'No eligible mechanics are currently available near your location.'}
                      </p>
                      {matchCounts && (
                        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-300 font-mono">
                          <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700">
                            Total: {matchCounts.totalMechanics ?? 0}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700">
                            Online &amp; Verified: {matchCounts.verifiedOnlineMechanics ?? 0}
                          </span>
                          {(matchCounts.offlineMechanics ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700">
                              Offline: {matchCounts.offlineMechanics}
                            </span>
                          )}
                          {(matchCounts.unverifiedMechanics ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-amber-950/50 border border-amber-500/30 text-amber-300">
                              Pending Verification: {matchCounts.unverifiedMechanics}
                            </span>
                          )}
                          {(matchCounts.busyMechanics ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700">
                              Busy: {matchCounts.busyMechanics}
                            </span>
                          )}
                          {(matchCounts.outsideRadiusMechanics ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700">
                              Outside Radius: {matchCounts.outsideRadiusMechanics}
                            </span>
                          )}
                          {(matchCounts.incompatibleMechanics ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700">
                              Incompatible Vehicle/Tools: {matchCounts.incompatibleMechanics}
                            </span>
                          )}
                        </div>
                      )}
                      <p>Please check your pinned location, adjust problem details, or retry searching.</p>
                      <div className="pt-1 flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={handleFindMechanics}
                          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
                        >
                          Retry Mechanic Search
                        </button>
                      </div>
                    </div>
                  ) : (
                    matchedMechanics.map((mech) => {
                      const isSelected = selectedMechanic?.mechanicId === mech.mechanicId;
                      return (
                        <div
                          key={mech.mechanicId}
                          onClick={() => setSelectedMechanic(mech)}
                          className={`auto-card-interactive p-4 rounded-2xl cursor-pointer border transition-all text-left flex flex-col md:flex-row items-start md:items-center justify-between gap-4 ${
                            isSelected
                              ? 'auto-service-card-selected bg-amber-500/15 border-amber-500 shadow-lg'
                              : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-start gap-3.5">
                            <img
                              src={mech.avatar}
                              alt={mech.name}
                              className="w-12 h-12 rounded-xl object-cover ring-2 ring-slate-800 shrink-0"
                            />
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-bold text-sm text-white">{mech.name}</h4>
                                {mech.isVerified && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold">
                                    <ShieldCheck className="w-3 h-3" />
                                    Verified
                                  </span>
                                )}
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                  Available Online
                                </span>
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700">
                                  Match {mech.matchingScore}%
                                </span>
                                {mech.isFallback && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                    Fallback
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-400">{mech.workshopName}</p>

                              <div className="flex items-center gap-2.5 text-xs text-slate-300 mt-1.5 flex-wrap">
                                <span className="text-amber-400 font-bold">★ {mech.rating}</span>
                                <span>({mech.reviewCount} reviews)</span>
                                <span>•</span>
                                <span>{mech.experienceYears}y exp</span>
                                <span>•</span>
                                <span className="text-cyan-400 font-medium">
                                  📍 {mech.roadDistanceKm ?? mech.distanceKm} km {mech.distanceSource === 'routing_service' ? '(Road)' : '(Est. road)'}
                                </span>
                                {mech.straightLineDistanceKm !== undefined && (
                                  <span className="text-[10px] text-slate-500">
                                    [{mech.straightLineDistanceKm} km straight]
                                  </span>
                                )}
                                <span>•</span>
                                <span className="text-emerald-400 font-bold">⏱️ Est. ~{mech.etaMinutes} mins arrival</span>
                              </div>

                              <div className="flex flex-wrap gap-1.5 mt-2">
                                {mech.matchedEquipment.slice(0, 3).map((eq, i) => (
                                  <span key={i} className="text-[10px] px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-500/30 text-emerald-300">
                                    ✓ {eq}
                                  </span>
                                ))}
                                {mech.missingEquipment && mech.missingEquipment.slice(0, 2).map((eq, i) => (
                                  <span key={`m-${i}`} className="text-[10px] px-2 py-0.5 rounded bg-amber-950/60 border border-amber-500/30 text-amber-300">
                                    ⚠ Missing: {eq}
                                  </span>
                                ))}
                              </div>
                              {mech.fallbackReason && (
                                <p className="text-[10px] text-amber-300/90 mt-1.5">Note: {mech.fallbackReason}</p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between md:flex-col md:items-end w-full md:w-auto shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-800">
                            <div>
                              <div className="text-[10px] text-slate-400 md:text-right">Base Service</div>
                              <div className="text-base font-extrabold text-amber-400">
                                ₹{mech.baseServiceFee}
                              </div>
                            </div>
                            <span className={`text-xs px-3 py-1 rounded-xl font-bold mt-2 transition-all ${
                              isSelected
                                ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/30'
                                : 'bg-slate-800 text-slate-300'
                            }`}>
                              {isSelected ? 'Selected' : 'Select'}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-slate-800">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentStep(4)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-semibold"
                  >
                    Cancel
                  </button>
                </div>

                <button
                  disabled={!selectedMechanic}
                  onClick={() => setCurrentStep(6)}
                  className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-lg shadow-amber-500/20"
                >
                  <span>Review & Confirm Booking</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 6: CONFIRMATION (Section 7 Booking System) */}
          {currentStep === 6 && (
            <div className="space-y-5 animate-in fade-in">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-400" />
                  Confirm Roadside Assistance Request
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Review the breakdown details, mechanic assignment, and transparent estimated pricing.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Details summary */}
                <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                    Incident & Vehicle Details
                  </h4>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between text-slate-300">
                      <span className="text-slate-500">Customer:</span>
                      <span className="font-semibold">{user?.name} ({user?.phone})</span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span className="text-slate-500">Vehicle:</span>
                      <span className="font-semibold">{chosenVehicle?.make} {chosenVehicle?.model} ({chosenVehicle?.regNo})</span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span className="text-slate-500">Problem(s):</span>
                      <span className="font-semibold capitalize truncate max-w-[220px]" title={problemTypes.map(p => p.replace(/_/g, ' ')).join(', ')}>
                        {problemTypes.length > 0
                          ? problemTypes.map(p => p.replace(/_/g, ' ')).join(', ')
                          : primaryProblemType.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span className="text-slate-500">Location:</span>
                      <span className="font-semibold truncate max-w-[200px]">{locationAddress}</span>
                    </div>
                  </div>

                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400 pt-2 border-t border-slate-800">
                    Assigned Mechanic
                  </h4>
                  <div className="flex items-center gap-3">
                    <img
                      src={selectedMechanic?.avatar}
                      alt={selectedMechanic?.name}
                      className="w-10 h-10 rounded-xl object-cover ring-1 ring-slate-700"
                    />
                    <div>
                      <div className="text-xs font-bold text-white">{selectedMechanic?.name}</div>
                      <div className="text-[11px] text-slate-400">{selectedMechanic?.workshopName}</div>
                      <div className="text-[10px] text-emerald-400 font-semibold">
                        ETA ~{selectedMechanic?.etaMinutes} mins • {selectedMechanic?.distanceKm} km away
                      </div>
                    </div>
                  </div>
                </div>

                {/* Section 13: Transparent Price Estimation */}
                <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3 flex flex-col justify-between">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                      Transparent Price Breakdown
                    </h4>
                    <div className="mt-3 space-y-2 text-xs">
                      <div className="flex justify-between text-slate-300">
                        <span>Base Callout & Inspection Fee</span>
                        <span className="font-mono">₹{selectedMechanic?.baseServiceFee || 150}</span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span>Travel Dispatch (~{selectedMechanic?.distanceKm} km)</span>
                        <span className="font-mono">₹{Math.round((selectedMechanic?.distanceKm || 2) * 25)}</span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span>Technical Labour (Estimated)</span>
                        <span className="font-mono">₹{diagnosis?.estimatedCost.labour || 250}</span>
                      </div>
                      {diagnosis?.estimatedCost.parts ? (
                        <div className="flex justify-between text-slate-300">
                          <span>Spare Parts (Estimated)</span>
                          <span className="font-mono">₹{diagnosis.estimatedCost.parts}</span>
                        </div>
                      ) : null}
                      <div className="pt-2 border-t border-slate-800 flex justify-between font-bold text-sm text-white">
                        <span>Estimated Total</span>
                        <span className="text-amber-400 font-mono">
                          ₹{(selectedMechanic?.baseServiceFee || 150) + Math.round((selectedMechanic?.distanceKm || 2) * 25) + (diagnosis?.estimatedCost.labour || 250) + (diagnosis?.estimatedCost.parts || 0)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[10px] text-slate-500 italic mt-3">
                    * The final bill will be confirmed after on-site physical inspection. Any additional parts or charges require your direct approval before being added.
                  </p>
                </div>
              </div>

              {bookingError && (
                <div className="animate-error-shake p-3.5 rounded-xl bg-red-950/80 border border-red-500/60 text-red-200 text-xs flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                    <span>{bookingError}</span>
                  </div>
                  <button
                    type="button"
                    disabled={isSubmittingBooking}
                    onClick={() => handleConfirmBooking()}
                    className="px-3 py-1 rounded-lg bg-red-500 hover:bg-red-400 text-white font-bold text-[11px] shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div className="flex justify-between pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCurrentStep(5)}
                  className="btn-auto px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Back
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="btn-auto px-4 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSubmittingBooking || !selectedMechanic || matchedMechanics.length === 0}
                    onClick={handleConfirmBooking}
                    className="btn-auto px-8 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-slate-950 font-black text-sm flex items-center gap-2 shadow-xl shadow-amber-500/25 cursor-pointer"
                  >
                    {isSubmittingBooking ? (
                      <>
                        <div className="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                        <span>Dispatching Certified Rescue Unit...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-5 h-5 text-slate-950" />
                        <span>Confirm Booking</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
