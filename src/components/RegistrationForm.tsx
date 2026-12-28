'use client';

import React, { useRef, useState } from 'react';
import { PlayerFormData, BattingStyle, BowlingStyle, PlayingRole } from '@/lib/types';
import { RoleSelector } from './RoleSelector';
import { compressImage, validatePhoneNumber, clean10DigitPhone } from '@/lib/utils';
import {
  Upload,
  User,
  Phone,
  Calendar,
  Lock,
  ArrowRight,
  Trash2,
  FileText,
  AlertCircle,
  Sparkles,
  Camera,
  CheckCircle2,
  Zap,
  ShieldCheck,
  Award,
  Swords,
  Flame,
  Check,
  CreditCard,
  Gavel,
  AlertTriangle,
  ShieldAlert,
} from 'lucide-react';

interface RegistrationFormProps {
  formData: PlayerFormData;
  onChange: (updated: Partial<PlayerFormData>) => void;
  onSubmit: () => void;
  isLoading: boolean;
  registrationFee: number;
}

export const RegistrationForm: React.FC<RegistrationFormProps> = ({
  formData,
  onChange,
  onSubmit,
  isLoading,
  registrationFee,
}) => {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isCompressing, setIsCompressing] = useState(false);
  const [agreedToRules, setAgreedToRules] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const battingStyles: BattingStyle[] = ['Right-hand', 'Left-hand'];
  const bowlingStyles: BowlingStyle[] = [
    'Right-arm Fast',
    'Right-arm Spin',
    'Left-arm Fast',
    'Left-arm Spin',
    'None',
  ];

  const quickAgeOptions = ['18', '20', '22', '24', '26', '28'];

  const quickAchievementTags = [
    'District Level Player',
    'Top Order Batsman (SR 140+)',
    'Strike Bowler (4-over quota)',
    'Hard-hitting Finisher',
    '5-Wicket Haul in League',
    'Century in Local Tournament',
  ];

  const isFree = registrationFee === 0;

  // Validate entire form before triggering submission
  const validateAndSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};

    if (!formData.fullName.trim()) {
      newErrors.fullName = 'Full Name is required';
    } else if (formData.fullName.trim().length < 2) {
      newErrors.fullName = 'Name must be at least 2 characters';
    }

    if (!formData.phone.trim()) {
      newErrors.phone = 'WhatsApp / Phone number is required';
    } else if (!validatePhoneNumber(formData.phone)) {
      newErrors.phone = 'Please enter a valid 10-digit mobile number';
    }

    const ageNum = Number(formData.age);
    if (!formData.age) {
      newErrors.age = 'Age is required';
    } else if (isNaN(ageNum) || ageNum < 10 || ageNum > 70) {
      newErrors.age = 'Valid age between 10 and 70 is required';
    }

    if (!formData.role) {
      newErrors.role = 'Please select your primary playing role';
    }

    if (!formData.photoUrl || !formData.photoUrl.trim()) {
      newErrors.photo = 'Player passport / profile photo is mandatory to enter the auction (फोटो अपलोड करना अनिवार्य है)';
    }

    if (!agreedToRules) {
      newErrors.rules = 'Please agree to tournament rules to proceed';
    }

    setErrors(newErrors);

    if (Object.keys(newErrors).length === 0) {
      onSubmit();
    } else {
      const firstErrorField = Object.keys(newErrors)[0];
      const element = document.getElementById(`field-${firstErrorField}`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  };

  // Handle Photo File Upload
  const handlePhotoUpload = async (file: File) => {
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setErrors((prev) => ({ ...prev, photo: 'Please select a valid image file (JPG, PNG, WEBP)' }));
      return;
    }

    try {
      setIsCompressing(true);
      const compressedBase64 = await compressImage(file, 600, 600, 0.85);
      onChange({ photoUrl: compressedBase64 });
      setErrors((prev) => {
        const copy = { ...prev };
        delete copy.photo;
        return copy;
      });
    } catch (err) {
      console.error('Image compression failed:', err);
      setErrors((prev) => ({ ...prev, photo: 'Failed to process image. Try another photo.' }));
    } finally {
      setIsCompressing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handlePhotoUpload(file);
    }
  };

  const removePhoto = () => {
    onChange({ photoUrl: '' });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const addAchievementTag = (tag: string) => {
    const current = formData.stats.trim();
    if (current.includes(tag)) return;
    const updated = current ? `${current}, ${tag}` : tag;
    if (updated.length <= 400) {
      onChange({ stats: updated });
    }
  };

  // Check section completion
  const isSection1Complete = Boolean(formData.fullName.trim() && formData.phone.trim() && formData.age && formData.photoUrl);
  const isSection2Complete = Boolean(
    isSection1Complete &&
    formData.role &&
    formData.battingStyle &&
    (formData.role === 'Pure Batsman' || (formData.bowlingStyle && formData.bowlingStyle !== 'None'))
  );

  return (
    <form onSubmit={validateAndSubmit} className="space-y-5">
      
      {/* Pro Connected Step Progress Bar (Mobile + Desktop) */}
      <div className="glass-card rounded-2xl px-3 py-3 sm:px-5 sm:py-4">
        <div className="relative grid grid-cols-4 gap-1 text-center">
          {/* Connecting Progress Line */}
          <div className="absolute top-3.5 left-[12.5%] right-[12.5%] h-[2px] bg-white/10 -z-0">
            <div
              className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-cyan-400 transition-all duration-500 rounded-full"
              style={{
                width: isSection2Complete
                  ? formData.stats.trim()
                    ? '100%'
                    : '66%'
                  : isSection1Complete
                  ? '33%'
                  : '0%',
              }}
            />
          </div>

          <div className="flex flex-col items-center relative z-10">
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-[11px] font-black transition-all ${
                isSection1Complete
                  ? 'bg-emerald-400 text-slate-950 shadow-[0_0_14px_rgba(16,232,123,0.5)]'
                  : 'bg-gradient-to-br from-amber-300 to-amber-500 text-slate-950 shadow-[0_0_14px_rgba(245,158,11,0.45)]'
              }`}
            >
              {isSection1Complete ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '1'}
            </div>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-200 mt-1.5">
              Identity
            </span>
          </div>

          <div className="flex flex-col items-center relative z-10">
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-[11px] font-black transition-all ${
                isSection2Complete
                  ? 'bg-emerald-400 text-slate-950 shadow-[0_0_14px_rgba(16,232,123,0.5)]'
                  : isSection1Complete
                  ? 'bg-gradient-to-br from-amber-300 to-amber-500 text-slate-950 shadow-[0_0_14px_rgba(245,158,11,0.45)]'
                  : 'bg-slate-900/90 text-slate-400 border border-white/15'
              }`}
            >
              {isSection2Complete ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '2'}
            </div>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-300 mt-1.5">
              Role
            </span>
          </div>

          <div className="flex flex-col items-center relative z-10">
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-[11px] font-black transition-all ${
                formData.stats.trim()
                  ? 'bg-emerald-400 text-slate-950 shadow-[0_0_14px_rgba(16,232,123,0.5)]'
                  : 'bg-slate-900/90 text-slate-400 border border-white/15'
              }`}
            >
              {formData.stats.trim() ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '3'}
            </div>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-300 mt-1.5">
              Stats
            </span>
          </div>

          <div className="flex flex-col items-center relative z-10">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-slate-900/90 text-amber-300 border border-amber-400/40 flex items-center justify-center text-[11px] font-black">
              {isFree ? <Zap className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            </div>
            <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-amber-300/90 mt-1.5">
              {isFree ? 'Pass' : 'Confirm'}
            </span>
          </div>

        </div>
      </div>

      {/* SECTION 1: Player Identity & Photo */}
      <div className="relative rounded-3xl glass-card p-4 sm:p-6">
        <div className="flex items-center justify-between pb-3.5 mb-5 border-b border-white/10">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-tr from-amber-500 to-yellow-300 flex items-center justify-center text-slate-950 font-black text-sm shadow-lg shrink-0">
                1
              </div>
              <div>
                <h3 className="text-[15px] sm:text-base font-black uppercase tracking-tight text-white">
                  Player Identity & Photo
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
                  Official details printed on your digital player pass
                </p>
              </div>
            </div>

            {isSection1Complete && (
              <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-300 bg-emerald-500/15 px-2.5 py-1 rounded-full border border-emerald-400/30 shrink-0">
                <CheckCircle2 className="w-3 h-3" /> Ready
              </span>
            )}
          </div>

          {/* Sleek Compact Horizontal Photo Uploader */}
          <div className="mb-5" id="field-photo">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-200">
                Passport Photo <span className="text-amber-400">*</span>
              </label>
              <span className="px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/30 text-rose-300 text-[10px] font-bold">
                Mandatory / ज़रूरी
              </span>
            </div>

            <div className={`flex flex-row items-center gap-4 p-3.5 sm:p-4 rounded-2xl border transition-all ${
              errors.photo
                ? 'border-rose-500 bg-rose-950/25 shadow-[0_0_24px_rgba(244,63,94,0.28)]'
                : 'glass-surface hover:border-white/25'
            }`}>
              
              {/* Photo Avatar Frame */}
              <div className="relative group shrink-0">
                <div className="w-20 h-20 sm:w-22 sm:h-22 rounded-2xl p-[2px] bg-gradient-to-tr from-amber-400 via-yellow-300 to-emerald-400 shadow-[0_0_18px_rgba(245,158,11,0.25)]">
                  <div className="w-full h-full rounded-[14px] bg-slate-950/90 overflow-hidden flex items-center justify-center relative">
                    {formData.photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={formData.photoUrl}
                        alt="Player passport photo"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <User className="w-8 h-8 text-slate-500" />
                    )}

                    {isCompressing && (
                      <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center text-amber-400">
                        <div className="w-5 h-5 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mb-1"></div>
                        <span className="text-[8px] font-black uppercase">Wait</span>
                      </div>
                    )}
                  </div>
                </div>

                {formData.photoUrl && (
                  <button
                    type="button"
                    onClick={removePhoto}
                    className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95"
                    title="Remove Photo"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Action Buttons & Helpers */}
              <div className="flex-1 min-w-0 text-left">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                  id="player-photo-input"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isCompressing}
                    className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 hover:from-amber-300 hover:to-yellow-200 text-slate-950 text-[11px] sm:text-xs font-black uppercase tracking-wider shadow-[0_0_20px_rgba(245,158,11,0.3)] transition-all transform active:scale-95 flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5 shrink-0" />
                    <span>{formData.photoUrl ? 'Change Photo' : 'Upload Photo'}</span>
                  </button>

                  {formData.photoUrl && (
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[10px] font-bold inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3" /> Attached
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-slate-400 mt-1.5 leading-snug">
                  Clear selfie or passport photo for live auction screen.
                </p>
                {errors.photo && (
                  <div className="flex items-center gap-1.5 text-[11px] text-rose-300 font-bold mt-2 bg-rose-500/15 border border-rose-400/30 px-2.5 py-1.5 rounded-xl">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                    <span>{errors.photo}</span>
                  </div>
                )}
              </div>

            </div>
          </div>

          {/* Full Name & Phone & Age Fields Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 sm:gap-5">
            
            {/* Full Name */}
            <div className="sm:col-span-12 md:col-span-6" id="field-fullName">
              <label className="block text-xs font-black uppercase tracking-wider text-slate-200 mb-2">
                Player Full Name <span className="text-amber-400">*</span>
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  placeholder="e.g. Virat Sharma"
                  value={formData.fullName}
                  onChange={(e) => {
                    onChange({ fullName: e.target.value });
                    if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: '' }));
                  }}
                  className={`w-full pl-10 pr-4 py-3 rounded-xl glass-input text-white text-sm focus:outline-none placeholder:text-slate-400 font-medium ${
                    errors.fullName
                      ? 'border-rose-500 ring-2 ring-rose-500/30'
                      : ''
                  }`}
                />
              </div>
              {errors.fullName ? (
                <p className="text-xs text-rose-400 mt-1.5 flex items-center gap-1 font-semibold">
                  <AlertCircle className="w-3 h-3" /> {errors.fullName}
                </p>
              ) : (
                <p className="text-[11px] text-slate-500 mt-1">Name printed on your official digital ticket</p>
              )}
            </div>

            {/* WhatsApp / Phone with Fixed +91 Badge */}
            <div className="sm:col-span-7 md:col-span-4" id="field-phone">
              <label className="block text-xs font-black uppercase tracking-wider text-slate-200 mb-2">
                WhatsApp / Mobile <span className="text-amber-400">*</span>
              </label>
              <div className="relative flex rounded-xl glass-input overflow-hidden focus-within:border-amber-400/70 focus-within:ring-2 focus-within:ring-amber-400/20 transition-all">
                <div className="px-3 py-3 bg-white/[0.06] border-r border-white/10 text-xs font-black text-amber-300 flex items-center gap-1 select-none shrink-0">
                  <span>🇮🇳</span>
                  <span>+91</span>
                </div>
                <input
                  type="tel"
                  maxLength={10}
                  placeholder="10-digit number"
                  value={formData.phone}
                  onChange={(e) => {
                    const cleaned = clean10DigitPhone(e.target.value);
                    onChange({ phone: cleaned });
                    if (errors.phone) setErrors((prev) => ({ ...prev, phone: '' }));
                  }}
                  className="w-full px-3 py-3 bg-transparent text-white text-sm focus:outline-none placeholder:text-slate-400 font-mono font-bold tracking-wider"
                />
              </div>
              {errors.phone ? (
                <p className="text-xs text-rose-400 mt-1.5 flex items-center gap-1 font-semibold">
                  <AlertCircle className="w-3 h-3" /> {errors.phone}
                </p>
              ) : (
                <p className="text-[11px] text-slate-500 mt-1">Your player pass will be sent here</p>
              )}
            </div>

            {/* Age Input with Quick Chips */}
            <div className="sm:col-span-5 md:col-span-2" id="field-age">
              <label className="block text-xs font-black uppercase tracking-wider text-slate-200 mb-2">
                Age <span className="text-amber-400">*</span>
              </label>
              <div className="relative">
                <input
                  type="number"
                  min={10}
                  max={70}
                  placeholder="24"
                  value={formData.age}
                  onChange={(e) => {
                    onChange({ age: e.target.value });
                    if (errors.age) setErrors((prev) => ({ ...prev, age: '' }));
                  }}
                  className={`w-full px-3 py-3 rounded-xl glass-input text-white text-sm text-center focus:outline-none placeholder:text-slate-400 font-bold ${
                    errors.age
                      ? 'border-rose-500 ring-2 ring-rose-500/30'
                      : ''
                  }`}
                />
              </div>

              {/* Quick Age Select Chips */}
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {quickAgeOptions.map((qAge) => (
                  <button
                    type="button"
                    key={qAge}
                    onClick={() => {
                      onChange({ age: qAge });
                      if (errors.age) setErrors((prev) => ({ ...prev, age: '' }));
                    }}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-all ${
                      formData.age === qAge
                        ? 'bg-amber-400 text-slate-950 font-black shadow-sm'
                        : 'glass-pill text-slate-300 hover:text-white'
                    }`}
                  >
                    {qAge}
                  </button>
                ))}
              </div>
              {errors.age && <p className="text-xs text-rose-400 mt-1 font-semibold">{errors.age}</p>}
            </div>

          </div>
        </div>

      {/* SECTION 2: Cricket Role & Playing Specialization */}
      <div className="relative rounded-3xl glass-card p-4 sm:p-6">
        <div className="flex items-center justify-between pb-3.5 mb-5 border-b border-white/10">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-slate-950 font-black shadow-lg">
                2
              </div>
              <div>
                <h3 className="text-base font-black uppercase tracking-tight text-white font-sans">
                  Cricket Role & Tactical Style
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select your primary role for the official auction draft list
                </p>
              </div>
            </div>

            {isSection2Complete && (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-black text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
                <CheckCircle2 className="w-3.5 h-3.5" /> Selected
              </span>
            )}
          </div>

          {/* Primary Role Selector */}
          <div id="field-role" className="mb-6">
            <RoleSelector
              selectedRole={formData.role}
              onChange={(role: PlayingRole) => {
                if (role === 'Pure Batsman') {
                  onChange({ role, bowlingStyle: 'None' });
                } else if (formData.bowlingStyle === 'None') {
                  onChange({ role, bowlingStyle: 'Right-arm Fast' });
                } else {
                  onChange({ role });
                }
                if (errors.role) setErrors((prev) => ({ ...prev, role: '' }));
              }}
              error={errors.role}
            />
          </div>

          {/* Batting Hand & Bowling Style Segmented Controls */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 pt-2">
            
            {/* Batting Hand */}
            <div className={formData.role === 'Pure Batsman' ? 'md:col-span-12' : 'md:col-span-5'}>
              <label className="block text-xs font-black uppercase tracking-wider text-slate-200 mb-2">
                Batting Hand <span className="text-amber-400">*</span>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {battingStyles.map((style) => {
                  const isSelected = formData.battingStyle === style;
                  return (
                    <button
                      type="button"
                      key={style}
                      onClick={() => onChange({ battingStyle: style })}
                      className={`py-3 px-3 rounded-xl border text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-2 ${
                        isSelected
                          ? 'border-amber-300 bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 shadow-[0_0_20px_rgba(245,158,11,0.4)] scale-[1.02]'
                          : 'glass-pill text-slate-200 hover:bg-white/[0.12] hover:text-white'
                      }`}
                    >
                      <Swords className="w-3.5 h-3.5" />
                      <span>{style}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bowling Style - Completely hidden when role is Pure Batsman */}
            {formData.role !== 'Pure Batsman' && (
              <div className="md:col-span-7 animate-in fade-in duration-200">
                <label className="block text-xs font-black uppercase tracking-wider text-slate-200 mb-2">
                  Bowling Specialization <span className="text-amber-400">*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {bowlingStyles
                    .filter((style) => style !== 'None')
                    .map((style) => {
                      const isSelected = formData.bowlingStyle === style;
                      return (
                        <button
                          type="button"
                          key={style}
                          onClick={() => onChange({ bowlingStyle: style })}
                          className={`py-2.5 px-2 rounded-xl border text-[11px] font-black text-center transition-all ${
                            isSelected
                              ? 'border-emerald-300 bg-gradient-to-r from-emerald-400 to-teal-300 text-slate-950 shadow-[0_0_20px_rgba(16,232,123,0.4)] scale-[1.02]'
                              : 'glass-pill text-slate-200 hover:bg-white/[0.12] hover:text-white'
                          }`}
                        >
                          {style}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        </div>

      {/* SECTION 3: Career Achievements & Quick Tags */}
      <div className="relative rounded-3xl glass-card p-4 sm:p-6">
        <div className="flex items-center gap-3 pb-3.5 mb-4 border-b border-white/10">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-500 to-blue-400 flex items-center justify-center text-slate-950 font-black shadow-lg">
              3
            </div>
            <div>
              <h3 className="text-base font-black uppercase tracking-tight text-white font-sans">
                Career Stats & Standout Highlights <span className="text-slate-500 font-normal text-xs">(Optional)</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Highlight your top scores, bowling figures, or club representations
              </p>
            </div>
          </div>

          {/* Quick Insert Badges */}
          <div className="mb-3">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-2">
              💡 Quick Tap to Add to Your Profile:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {quickAchievementTags.map((tag) => (
                <button
                  type="button"
                  key={tag}
                  onClick={() => addAchievementTag(tag)}
                  className="px-3 py-1.5 rounded-xl glass-pill hover:bg-white/[0.12] hover:border-cyan-400/50 text-slate-200 hover:text-cyan-200 text-[11px] font-semibold transition-all active:scale-95"
                >
                  + {tag}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <textarea
              rows={3}
              maxLength={400}
              placeholder="e.g. Highest score 92* off 44 balls. 5-wicket haul (5/18) in District Championship. Opening bowler for local club."
              value={formData.stats}
              onChange={(e) => onChange({ stats: e.target.value })}
              className="w-full p-4 rounded-2xl glass-input text-white text-sm focus:outline-none placeholder:text-slate-400 transition-all leading-relaxed"
            />
            <div className="flex justify-between items-center text-[10px] text-slate-500 mt-1 px-1">
              <span>Teams & franchises review these stats during the auction bidding</span>
              <span>{formData.stats.length}/400</span>
            </div>
          </div>
        </div>

      {/* SECTION 4: Final Payment & Instant Pass Issuance */}
      <div className="relative rounded-3xl glass-card p-5 sm:p-7">
        
        {/* Header row with Badge and Pass Type */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-5 mb-5 border-b border-white/10">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span
                className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full flex items-center gap-1.5 ${
                  isFree
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'bg-amber-400/15 text-amber-400 border border-amber-400/30'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${isFree ? 'bg-emerald-400' : 'bg-amber-400'} animate-ping`} />
                {isFree ? 'Free Registration' : 'Official Entry'}
              </span>
            </div>
            <h4 className="text-xl sm:text-2xl font-black text-white uppercase tracking-tight font-sans">
              {isFree ? 'Claim Free Auction Pass' : 'Complete Registration & Issue Pass'}
            </h4>
            <p className="text-xs text-slate-400 mt-1">
              {isFree
                ? 'Zero registration charges. Instant player pass will be generated.'
                : `Pay ₹${registrationFee} entry fee to confirm your player registration.`}
            </p>
          </div>

          {/* Fee Callout Box */}
          <div className="w-full sm:w-auto px-5 py-3 rounded-2xl glass-surface text-center sm:text-right shrink-0">
            <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">
              Registration Fee
            </span>
            <span
              className={`text-2xl sm:text-3xl font-black font-sans ${
                isFree ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {isFree ? 'FREE (₹0)' : `₹${registrationFee}`}
            </span>
          </div>
        </div>

        {/* TOURNAMENT RULES & TERMS & CONDITIONS (नियम व शर्तें) */}
        <div className="mb-6 p-4 sm:p-5 rounded-2xl glass-surface">
          <div className="flex items-center justify-between mb-3.5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <Gavel className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block">
                  Mandatory Player Guidelines
                </span>
                <h4 className="text-sm sm:text-base font-black uppercase text-white tracking-tight">
                  Tournament Rules & Terms (नियम व शर्तें)
                </h4>
              </div>
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider text-rose-400 bg-rose-500/10 px-2.5 py-0.5 rounded-full border border-rose-500/25 shrink-0">
              Strict Rules
            </span>
          </div>

          <p className="text-xs text-slate-400 mb-3.5">
            Registration karne se pehle sabhi niyam dhyan se padhein aur sehmat hone par hi submit karein:
          </p>

          <div className="space-y-2.5 text-xs">
            {/* Rule 1 */}
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.04] border border-white/10">
              <div className="w-6 h-6 rounded-lg bg-rose-500/15 text-rose-400 flex items-center justify-center shrink-0 mt-0.5">
                <ShieldAlert className="w-3.5 h-3.5" />
              </div>
              <div className="flex-1 text-slate-300 leading-relaxed">
                <strong className="text-white block sm:inline font-bold">1. Sold hone ke baad Matches me Available rehna zaroori: </strong>
                Agar aap auction me kisi team dwara khareede (sold) jaate hain aur matches ke waqt available nahi rehte, toh aapko committee dwara aage ke tournaments ke liye <span className="text-rose-400 font-bold uppercase underline">AUTOMATICALLY BANNED</span> kar diya jayega.
              </div>
            </div>

            {/* Rule 2 */}
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.04] border border-white/10">
              <div className="w-6 h-6 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div className="flex-1 text-slate-300 leading-relaxed">
                <strong className="text-white block sm:inline font-bold">2. Available hon tabhi form bharein: </strong>
                Agar aap auction date aur sabhi matches par physically present aur available ho sakte hain, tabhi registration form bharein.
              </div>
            </div>

            {/* Rule 3 */}
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.04] border border-white/10">
              <div className="w-6 h-6 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0 mt-0.5">
                <Camera className="w-3.5 h-3.5" />
              </div>
              <div className="flex-1 text-slate-300 leading-relaxed">
                <strong className="text-white block sm:inline font-bold">3. Genuine Photo & Real Details Mandatory: </strong>
                Player ki asli passport/selfie photo aur sahi naam/details hona anivarya hai. Photo na dalne par ya galat naam hone par organizer ke paas player ko auction list se <span className="text-amber-400 font-bold">Hataane (Disqualify karne)</span> ka poora adhikaar hai.
              </div>
            </div>
          </div>

          {/* Rules Acceptance Checkbox */}
          <label className="flex items-center gap-3 mt-3.5 pt-3 border-t border-slate-800/80 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={agreedToRules}
              onChange={(e) => setAgreedToRules(e.target.checked)}
              className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-0 focus:ring-offset-0 cursor-pointer accent-amber-400"
            />
            <span className="text-xs text-slate-200 font-bold">
              Main sabhi niyam aur sharto se sehmat hoon (I agree to all tournament terms & conditions)
            </span>
          </label>
          {errors.rules && <p className="text-xs text-rose-400 font-bold mt-1.5">{errors.rules}</p>}
        </div>

        {/* Big Glowing Action Button */}
        {isFree ? (
          <button
            type="submit"
            disabled={isLoading || isCompressing}
            className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-emerald-500 via-green-400 to-emerald-500 hover:from-emerald-400 hover:to-green-400 text-slate-950 font-black text-base uppercase tracking-wider shadow-[0_0_25px_rgba(16,232,123,0.35)] transition-all transform active:scale-[0.99] flex items-center justify-center gap-3 disabled:opacity-60 disabled:cursor-not-allowed group cursor-pointer"
          >
            {isLoading ? (
              <div className="flex items-center gap-2.5">
                <div className="w-5 h-5 border-3 border-slate-950 border-t-transparent rounded-full animate-spin"></div>
                <span>Generating Official Player Pass...</span>
              </div>
            ) : (
              <>
                <CheckCircle2 className="w-5 h-5 text-slate-950" />
                <span>Confirm Free Registration & Get Pass (₹0)</span>
                <ArrowRight className="w-5 h-5 text-slate-950 group-hover:translate-x-1 transition-transform" />
              </>
            )}
          </button>
        ) : (
          <div className="space-y-3">
            <button
              type="submit"
              disabled={isLoading || isCompressing}
              className="w-full py-4 sm:py-5 px-6 rounded-2xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 hover:from-amber-300 hover:to-yellow-300 text-slate-950 font-black text-base sm:text-lg uppercase tracking-wider shadow-[0_0_35px_rgba(245,158,11,0.35)] border border-yellow-200/60 transition-all transform active:scale-[0.99] flex items-center justify-center gap-3 disabled:opacity-60 disabled:cursor-not-allowed group cursor-pointer"
            >
              {isLoading ? (
                <div className="flex items-center gap-2.5">
                  <div className="w-6 h-6 border-3 border-slate-950 border-t-transparent rounded-full animate-spin"></div>
                  <span>Connecting Razorpay Gateway...</span>
                </div>
              ) : (
                <>
                  <CreditCard className="w-6 h-6 text-slate-950 stroke-[2.5]" />
                  <span>PAY ₹{registrationFee} & ISSUE OFFICIAL PASS</span>
                  <ArrowRight className="w-6 h-6 text-slate-950 stroke-[2.5] group-hover:translate-x-1.5 transition-transform" />
                </>
              )}
            </button>

            {/* Supported Payment Gateways / UPI Bar */}
            <div className="p-3 rounded-2xl glass-surface flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-200">
              <span className="font-bold text-amber-300">Supported:</span>
              <span className="px-2.5 py-0.5 rounded-lg glass-pill text-slate-100 font-mono">Google Pay</span>
              <span className="px-2.5 py-0.5 rounded-lg glass-pill text-slate-100 font-mono">PhonePe</span>
              <span className="px-2.5 py-0.5 rounded-lg glass-pill text-slate-100 font-mono">Paytm</span>
              <span className="px-2.5 py-0.5 rounded-lg glass-pill text-slate-100 font-mono">BHIM / UPI</span>
              <span className="px-2.5 py-0.5 rounded-lg glass-pill text-slate-100 font-mono">Cards / NetBanking</span>
            </div>
          </div>
        )}

        {/* Trust & Guarantee Badges */}
        <div className="flex flex-wrap items-center justify-center gap-3 mt-4 pt-4 border-t border-slate-800/80 text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5 text-emerald-400 font-bold">
            <ShieldCheck className="w-3.5 h-3.5" /> 100% Secure & Verified
          </span>
          <span>•</span>
          <span>Instant Digital Pass</span>
          <span>•</span>
          <span>Official Auction Entry</span>
        </div>

      </div>

    </form>
  );
};
