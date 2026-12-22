<template>
  <div class="min-h-screen bg-slate-100/80 relative pb-28 text-slate-900 antialiased selection:bg-slate-900 selection:text-white" @click="closePopovers">
    <!-- ═══ STICKY TOP BAR ═══ -->
    <header
      class="sticky top-0 z-40 bg-white/95 backdrop-blur-xl border-b border-slate-200/90 shadow-xs px-3.5 sm:px-6"
      style="padding-top: max(env(safe-area-inset-top, 24px), 16px); padding-bottom: 10px;"
    >
      <div class="max-w-7xl mx-auto flex items-center justify-between gap-2.5">
        <!-- Left: Back & Title + Freshness Indicator -->
        <div class="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            @click="handleBack"
            class="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 flex items-center justify-center transition-all flex-shrink-0 cursor-pointer"
            title="Back to Home"
          >
            <i class="fa-solid fa-arrow-left text-sm"></i>
          </button>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <h1 class="text-sm sm:text-lg font-black text-slate-900 tracking-tight leading-none truncate">
                Line Debtors Analyzer
              </h1>
              <VersionBadge />
            </div>
            <!-- Live Freshness Pill -->
            <div class="flex items-center gap-1.5 mt-1 flex-wrap">
              <span
                class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold leading-none"
                :class="freshnessPillClass"
              >
                <span
                  class="w-1.5 h-1.5 rounded-full"
                  :class="freshnessDotClass"
                ></span>
                {{ freshnessLabel }}
              </span>
              <span v-if="!loading" class="text-[10px] text-slate-500 font-semibold truncate">
                {{ summaryStats.totalCount }} debtors • {{ groupList.length }} lines
              </span>
            </div>
          </div>
        </div>

        <!-- Right: View Switcher + Refresh + Sort -->
        <div class="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <!-- Desktop View Toggle -->
          <div class="hidden sm:flex items-center p-0.5 bg-slate-100 rounded-xl border border-slate-200/70">
            <button
              v-for="mode in ['Party View', 'Group View']"
              :key="mode"
              type="button"
              @click="viewMode = mode"
              class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer"
              :class="viewMode === mode ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'"
            >
              {{ mode === 'Party View' ? 'Parties' : 'Lines' }}
            </button>
          </div>

          <!-- Refresh Live Data Button -->
          <button
            type="button"
            @click="handleRefresh"
            :disabled="isSyncing"
            class="h-9 px-2.5 sm:px-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 active:scale-95 text-slate-700 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer disabled:opacity-60"
            title="Fetch Latest Data from GitHub"
          >
            <i class="fa-solid fa-rotate text-[11px]" :class="{ 'animate-spin text-orange-700': isSyncing }"></i>
            <span class="hidden sm:inline">{{ isSyncing ? 'Syncing' : 'Sync' }}</span>
          </button>

          <!-- Sort Dropdown -->
          <div class="relative" @click.stop>
            <button
              type="button"
              @click="showSortDropdown = !showSortDropdown"
              class="h-9 px-2.5 sm:px-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 active:scale-95 text-xs font-bold text-slate-700 flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
            >
              <i class="fa-solid fa-arrow-down-wide-short text-slate-500 text-[11px]"></i>
              <span class="hidden md:inline">{{ activeSortLabel }}</span>
            </button>

            <Transition name="fade-pop">
              <div
                v-if="showSortDropdown"
                class="absolute right-0 mt-1.5 w-60 bg-white rounded-2xl shadow-xl border border-slate-200 py-1.5 z-50 overflow-hidden"
              >
                <div class="px-3.5 py-2 text-[10px] font-black text-slate-400 uppercase tracking-wider border-b border-slate-100">
                  Sort Accounts
                </div>
                <button
                  v-for="opt in sortOptions"
                  :key="opt.key"
                  type="button"
                  @click="sortBy = opt.key; showSortDropdown = false"
                  class="w-full text-left px-3.5 py-2.5 text-xs font-bold flex items-center justify-between hover:bg-slate-50 transition-colors cursor-pointer"
                  :class="sortBy === opt.key ? 'text-slate-900 bg-slate-100' : 'text-slate-600'"
                >
                  <span class="flex items-center gap-2">
                    <i :class="['fa-solid', opt.icon, 'text-xs w-4 text-center', sortBy === opt.key ? 'text-slate-900' : 'text-slate-400']"></i>
                    {{ opt.label }}
                  </span>
                  <i v-if="sortBy === opt.key" class="fa-solid fa-check text-green-700 text-xs"></i>
                </button>
              </div>
            </Transition>
          </div>
        </div>
      </div>
    </header>

    <main class="max-w-7xl mx-auto px-3 sm:px-6 pt-3 space-y-3">
      <!-- ═══ INITIAL LOADING (Only when zero cached data exists) ═══ -->
      <div v-if="loading" class="py-24 flex flex-col items-center justify-center space-y-3">
        <div class="w-11 h-11 rounded-full border-3 border-slate-300 border-t-slate-900 animate-spin"></div>
        <p class="text-sm font-bold text-slate-700">Loading latest Line Debtors…</p>
        <p class="text-xs text-slate-400">Bypassing stale cache for fresh balances</p>
      </div>

      <!-- ═══ ERROR STATE ═══ -->
      <div v-else-if="error && currentList.length === 0" class="bg-red-50 border border-red-200 rounded-2xl p-6 text-center space-y-3">
        <i class="fa-solid fa-circle-exclamation text-red-700 text-3xl"></i>
        <div>
          <h3 class="text-base font-black text-red-900">Unable to load ledger data</h3>
          <p class="text-xs text-red-700 max-w-md mx-auto mt-1">{{ error }}</p>
        </div>
        <button
          type="button"
          @click="handleRefresh"
          class="px-5 py-2.5 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer"
        >
          Retry Sync
        </button>
      </div>

      <template v-else>
        <!-- ═══ EXECUTIVE HERO SUMMARY + 3-COLOR CATEGORY BAR (RED / DARK ORANGE / GREEN) ═══ -->
        <section class="bg-slate-900 text-white rounded-2xl p-3.5 sm:p-5 shadow-md space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                Total Line Receivable (Dr)
              </p>
              <div class="flex items-baseline gap-2 flex-wrap mt-0.5">
                <span class="text-2xl sm:text-3xl font-black tracking-tight tabular-nums">
                  {{ formatINR(summaryStats.totalOutstanding) }}
                </span>
                <span class="text-[11px] font-bold text-slate-400 tabular-nums">
                  ({{ formatCompactINR(summaryStats.totalOutstanding) }})
                </span>
              </div>
              <div class="flex items-center gap-2 flex-wrap mt-1.5 text-[10px] font-semibold">
                <span class="text-slate-300">
                  Net Recoverable:
                  <strong class="text-white tabular-nums">{{ formatCompactINR(summaryStats.netRecoverableOutstanding) }}</strong>
                </span>
                <span v-if="summaryStats.badDebtCount > 0" class="px-1.5 py-0.5 rounded bg-red-700/80 text-red-50">
                  {{ summaryStats.badDebtCount }} Bad Debt ({{ formatCompactINR(summaryStats.badDebtTotal) }})
                </span>
                <span v-if="summaryStats.advanceCount > 0" class="px-1.5 py-0.5 rounded bg-green-800/80 text-green-100">
                  {{ summaryStats.advanceCount }} Cr Advances excluded
                </span>
              </div>
            </div>

            <!-- Mobile View Mode Toggle -->
            <div class="sm:hidden flex flex-col gap-1 p-0.5 bg-slate-800 rounded-xl flex-shrink-0">
              <button
                type="button"
                @click="viewMode = 'Party View'"
                class="px-2.5 py-1.5 rounded-lg text-[10px] font-bold transition-all"
                :class="viewMode === 'Party View' ? 'bg-white text-slate-900' : 'text-slate-400'"
              >
                Parties
              </button>
              <button
                type="button"
                @click="viewMode = 'Group View'"
                class="px-2.5 py-1.5 rounded-lg text-[10px] font-bold transition-all"
                :class="viewMode === 'Group View' ? 'bg-white text-slate-900' : 'text-slate-400'"
              >
                Lines
              </button>
            </div>
          </div>

          <!-- 3-Segment Category Bar: Green / Dark Orange / Red -->
          <div class="space-y-1.5">
            <div class="h-2.5 w-full rounded-full overflow-hidden flex bg-slate-800">
              <div
                class="h-full bg-green-600 transition-all duration-300"
                :style="{ width: `${summaryStats.pctGreen}%` }"
                :title="`Current (0-30d): ${formatINR(summaryStats.greenTotal)}`"
              ></div>
              <div
                class="h-full bg-orange-600 transition-all duration-300"
                :style="{ width: `${summaryStats.pctOrange}%` }"
                :title="`Due (31-90d): ${formatINR(summaryStats.orangeTotal)}`"
              ></div>
              <div
                class="h-full bg-red-600 transition-all duration-300"
                :style="{ width: `${summaryStats.pctRed}%` }"
                :title="`Critical (90+d): ${formatINR(summaryStats.redTotal)}`"
              ></div>
            </div>
            <div class="flex items-center justify-between text-[10px] font-bold tabular-nums gap-2 flex-wrap">
              <span class="flex items-center gap-1.5 text-green-400">
                <span class="w-2 h-2 rounded-xs bg-green-500"></span>
                0–30d {{ summaryStats.pctGreen.toFixed(0) }}%
              </span>
              <span class="flex items-center gap-1.5 text-orange-400">
                <span class="w-2 h-2 rounded-xs bg-orange-500"></span>
                31–90d {{ summaryStats.pctOrange.toFixed(0) }}%
              </span>
              <span class="flex items-center gap-1.5 text-red-400">
                <span class="w-2 h-2 rounded-xs bg-red-500"></span>
                90+d {{ summaryStats.pctRed.toFixed(0) }}%
              </span>
            </div>
          </div>
        </section>

        <!-- ═══ 3 CATEGORY KPI CARDS (STRICT GREEN / DARK ORANGE / RED) ═══ -->
        <section class="grid grid-cols-3 gap-2 sm:gap-3">
          <!-- GREEN: CURRENT (0–30d) -->
          <button
            type="button"
            @click="toggleFilter('current')"
            class="text-left rounded-2xl p-2.5 sm:p-3.5 border-2 transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
            :class="activeAgingFilter === 'current'
              ? 'bg-green-700 border-green-700 text-white shadow-md'
              : 'bg-green-50 border-green-200 text-green-950 hover:border-green-400'"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="text-[9px] sm:text-[10px] font-black uppercase tracking-wider" :class="activeAgingFilter === 'current' ? 'text-green-100' : 'text-green-800'">
                Current
              </span>
              <span class="text-[9px] font-black px-1.5 py-0.5 rounded-md tabular-nums" :class="activeAgingFilter === 'current' ? 'bg-green-800 text-white' : 'bg-green-200/80 text-green-900'">
                {{ summaryStats.countCurrent }}
              </span>
            </div>
            <div class="text-xs sm:text-lg font-black tracking-tight tabular-nums mt-1 truncate">
              {{ formatCompactINR(summaryStats.greenTotal) }}
            </div>
            <div class="text-[9px] sm:text-[10px] font-semibold mt-0.5" :class="activeAgingFilter === 'current' ? 'text-green-100' : 'text-green-700'">
              0–30 Days
            </div>
          </button>

          <!-- DARK ORANGE: DUE (31–90d) -->
          <button
            type="button"
            @click="toggleFilter('due')"
            class="text-left rounded-2xl p-2.5 sm:p-3.5 border-2 transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
            :class="activeAgingFilter === 'due'
              ? 'bg-orange-700 border-orange-700 text-white shadow-md'
              : 'bg-orange-50 border-orange-200 text-orange-950 hover:border-orange-400'"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="text-[9px] sm:text-[10px] font-black uppercase tracking-wider" :class="activeAgingFilter === 'due' ? 'text-orange-100' : 'text-orange-800'">
                Due
              </span>
              <span class="text-[9px] font-black px-1.5 py-0.5 rounded-md tabular-nums" :class="activeAgingFilter === 'due' ? 'bg-orange-800 text-white' : 'bg-orange-200/80 text-orange-900'">
                {{ summaryStats.countDue }}
              </span>
            </div>
            <div class="text-xs sm:text-lg font-black tracking-tight tabular-nums mt-1 truncate">
              {{ formatCompactINR(summaryStats.orangeTotal) }}
            </div>
            <div class="text-[9px] sm:text-[10px] font-semibold mt-0.5" :class="activeAgingFilter === 'due' ? 'text-orange-100' : 'text-orange-700'">
              31–90 Days
            </div>
          </button>

          <!-- RED: CRITICAL (90+d) -->
          <button
            type="button"
            @click="toggleFilter('critical')"
            class="text-left rounded-2xl p-2.5 sm:p-3.5 border-2 transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
            :class="activeAgingFilter === 'critical'
              ? 'bg-red-700 border-red-700 text-white shadow-md'
              : 'bg-red-50 border-red-200 text-red-950 hover:border-red-400'"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="text-[9px] sm:text-[10px] font-black uppercase tracking-wider" :class="activeAgingFilter === 'critical' ? 'text-red-100' : 'text-red-800'">
                Critical
              </span>
              <span class="text-[9px] font-black px-1.5 py-0.5 rounded-md tabular-nums" :class="activeAgingFilter === 'critical' ? 'bg-red-800 text-white' : 'bg-red-200/80 text-red-900'">
                {{ summaryStats.countCritical }}
              </span>
            </div>
            <div class="text-xs sm:text-lg font-black tracking-tight tabular-nums mt-1 truncate">
              {{ formatCompactINR(summaryStats.redTotal) }}
            </div>
            <div class="text-[9px] sm:text-[10px] font-semibold mt-0.5" :class="activeAgingFilter === 'critical' ? 'text-red-100' : 'text-red-700'">
              90+ Days
            </div>
          </button>
        </section>

        <!-- ═══ POWERFUL FUZZY SEARCH BAR + LINE FILTER BUTTON ═══ -->
        <section class="space-y-2">
          <div class="flex items-center gap-2">
            <div class="relative flex-1 flex items-center">
              <i class="fa-solid fa-magnifying-glass absolute left-3.5 text-slate-400 text-sm pointer-events-none"></i>
              <input
                v-model="searchQuery"
                type="search"
                autocomplete="off"
                spellcheck="false"
                placeholder="Fuzzy search: party, spelling, line, bill #, acronym…"
                class="w-full h-11 rounded-2xl bg-white border border-slate-300/90 pl-10 pr-24 text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-700 shadow-xs transition-all"
              />
              <!-- Live Match Counter & Clear -->
              <div class="absolute right-2.5 flex items-center gap-1.5">
                <span
                  v-if="searchQuery.trim()"
                  class="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[10px] font-black tabular-nums"
                >
                  {{ filteredParties.length }}
                </span>
                <button
                  v-if="searchQuery"
                  type="button"
                  @click="searchQuery = ''"
                  class="w-6 h-6 rounded-full bg-slate-200 text-slate-600 hover:bg-slate-300 flex items-center justify-center text-[10px] cursor-pointer"
                  title="Clear search"
                >
                  <i class="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            <!-- Line / Route Multi-Filter Toggle -->
            <button
              type="button"
              @click="showLineDrawer = !showLineDrawer"
              class="h-11 px-3 rounded-2xl border text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all flex-shrink-0 cursor-pointer"
              :class="selectedGroups.length > 0 || showLineDrawer
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-300/90 text-slate-700 hover:bg-slate-50'"
            >
              <i class="fa-solid fa-route text-[11px]"></i>
              <span class="hidden sm:inline">Lines</span>
              <span
                v-if="selectedGroups.length > 0"
                class="px-1.5 py-0.2 rounded-full bg-white text-slate-900 text-[10px] font-black"
              >
                {{ selectedGroups.length }}
              </span>
            </button>
          </div>

          <!-- Smart Fuzzy Search Hint Strip -->
          <div v-if="searchQuery.trim() && fuzzyMatchCount > 0" class="flex items-center gap-2 text-[11px] text-slate-600 font-semibold px-1">
            <i class="fa-solid fa-wand-magic-sparkles text-orange-700 text-[10px]"></i>
            <span>Fuzzy engine matched <strong>{{ fuzzyMatchCount }}</strong> close / phonetic / typo result{{ fuzzyMatchCount === 1 ? '' : 's' }} so nothing is missed.</span>
          </div>
          <div v-else-if="!searchQuery.trim() && selectedGroups.length > 0" class="flex items-center gap-1.5 flex-wrap px-1">
            <span class="text-[10px] font-bold text-slate-500 uppercase">Filtered Lines:</span>
            <button
              v-for="g in selectedGroups"
              :key="g"
              type="button"
              @click="toggleGroupFilter(g)"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[10px] font-bold cursor-pointer"
            >
              {{ g }}
              <i class="fa-solid fa-xmark text-[9px] opacity-75"></i>
            </button>
            <button
              type="button"
              @click="selectedGroups = []"
              class="text-[10px] font-bold text-red-700 underline ml-1 cursor-pointer"
            >
              Clear
            </button>
          </div>

          <!-- Collapsible Line / Route Multi-Select Drawer -->
          <Transition name="fade-pop">
            <div v-if="showLineDrawer" class="bg-white rounded-2xl border border-slate-200 p-3 shadow-sm space-y-2.5">
              <div class="flex items-center justify-between">
                <span class="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                  Filter by Line / Route ({{ groupList.length }})
                </span>
                <div class="flex items-center gap-2">
                  <button
                    v-if="selectedGroups.length > 0"
                    type="button"
                    @click="selectedGroups = []"
                    class="text-[10px] font-bold text-red-700 hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                  <button
                    type="button"
                    @click="showLineDrawer = false"
                    class="text-[10px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
              <div class="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
                <button
                  v-for="g in groupList"
                  :key="g.groupName"
                  type="button"
                  @click="toggleGroupFilter(g.groupName)"
                  class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all flex items-center gap-1.5 cursor-pointer"
                  :class="selectedGroups.includes(g.groupName)
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'"
                >
                  <span>{{ g.groupName }}</span>
                  <span
                    class="text-[9px] font-black px-1 py-0.2 rounded tabular-nums"
                    :class="selectedGroups.includes(g.groupName) ? 'bg-slate-700 text-slate-100' : 'bg-slate-200 text-slate-600'"
                  >
                    {{ formatCompactINR(g.totalAmount) }}
                  </span>
                </button>
              </div>
            </div>
          </Transition>

          <!-- Granular Aging & Status Filter Pills -->
          <div class="flex items-center gap-1.5 overflow-x-auto pb-1 hide-scrollbar">
            <button
              type="button"
              @click="activeAgingFilter = 'all'"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === 'all' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'"
            >
              All ({{ summaryStats.totalCount }})
            </button>

            <button
              type="button"
              @click="toggleFilter('180plus')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === '180plus' ? 'bg-red-800 text-white border-red-800' : 'bg-red-50 text-red-900 border-red-200'"
            >
              180+d ({{ summaryStats.count180_plus }})
            </button>
            <button
              type="button"
              @click="toggleFilter('90_180')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === '90_180' ? 'bg-red-700 text-white border-red-700' : 'bg-red-50 text-red-800 border-red-200'"
            >
              91–180d ({{ summaryStats.count90_180 }})
            </button>
            <button
              type="button"
              @click="toggleFilter('61_90')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === '61_90' ? 'bg-orange-700 text-white border-orange-700' : 'bg-orange-50 text-orange-900 border-orange-200'"
            >
              61–90d ({{ summaryStats.count61_90 }})
            </button>
            <button
              type="button"
              @click="toggleFilter('31_60')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === '31_60' ? 'bg-orange-600 text-white border-orange-600' : 'bg-orange-50 text-orange-800 border-orange-200'"
            >
              31–60d ({{ summaryStats.count31_60 }})
            </button>
            <button
              type="button"
              @click="toggleFilter('0_30')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === '0_30' ? 'bg-green-700 text-white border-green-700' : 'bg-green-50 text-green-900 border-green-200'"
            >
              0–30d ({{ summaryStats.count0_30 }})
            </button>

            <span class="h-4 w-px bg-slate-300 flex-shrink-0 mx-0.5"></span>

            <button
              v-if="summaryStats.badDebtCount > 0"
              type="button"
              @click="toggleFilter('bad_debt')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === 'bad_debt' ? 'bg-red-900 text-white border-red-900' : 'bg-white text-red-800 border-red-200'"
            >
              Bad Debt ({{ summaryStats.badDebtCount }})
            </button>
            <button
              v-if="summaryStats.settledCount > 0"
              type="button"
              @click="toggleFilter('settled')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === 'settled' ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-700 border-slate-200'"
            >
              Settled ({{ summaryStats.settledCount }})
            </button>
            <button
              v-if="summaryStats.wholesalerCount > 0"
              type="button"
              @click="toggleFilter('wholesaler')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === 'wholesaler' ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-700 border-slate-200'"
            >
              Wholesaler ({{ summaryStats.wholesalerCount }})
            </button>
            <button
              v-if="summaryStats.advanceCount > 0"
              type="button"
              @click="toggleFilter('advances')"
              class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all cursor-pointer"
              :class="activeAgingFilter === 'advances' ? 'bg-green-800 text-white border-green-800' : 'bg-white text-green-800 border-green-200'"
            >
              Advances Cr ({{ summaryStats.advanceCount }})
            </button>
          </div>
        </section>

        <!-- ═══ PARTY VIEW ═══ -->
        <section v-if="viewMode === 'Party View'" class="space-y-2.5">
          <!-- Filtered Result Total Summary Strip -->
          <div v-if="filteredParties.length > 0 && (searchQuery.trim() || activeAgingFilter !== 'all' || selectedGroups.length > 0)" class="flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold">
            <span class="text-slate-600">
              Showing <strong class="text-slate-900">{{ filteredParties.length }}</strong>
              {{ activeAgingFilter === 'advances' ? 'advance accounts' : 'parties' }}
            </span>
            <span class="tabular-nums" :class="activeAgingFilter === 'advances' ? 'text-green-700' : 'text-slate-900'">
              Total: {{ formatINR(filteredTotalAmount) }}
            </span>
          </div>

          <!-- Empty State -->
          <div v-if="filteredParties.length === 0" class="bg-white rounded-2xl p-10 text-center border border-slate-200 space-y-3">
            <div class="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto text-slate-400 text-lg">
              <i class="fa-solid fa-magnifying-glass"></i>
            </div>
            <h3 class="text-sm font-black text-slate-900">No matching parties found</h3>
            <p class="text-xs text-slate-500 max-w-sm mx-auto">
              Fuzzy search already checks typos, phonetic spelling, initials, line names, and bill numbers. Try clearing filters.
            </p>
            <button
              type="button"
              @click="resetAllFilters"
              class="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              Reset All Filters
            </button>
          </div>

          <!-- Party Cards -->
          <article
            v-for="party in visibleParties"
            :key="party.ledgerName + '|' + party.groupName"
            class="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition-all overflow-hidden flex"
          >
            <!-- Left 4px Strict Category Color Stripe (Green / Dark Orange / Red) -->
            <div class="w-1.5 flex-shrink-0" :class="getCategoryMeta(party.riskCategory, party.isAdvance).stripe"></div>

            <div class="flex-1 min-w-0 p-3 sm:p-4 space-y-2.5">
              <!-- Card Top Row -->
              <div class="flex items-start justify-between gap-2.5">
                <div class="min-w-0 flex-1">
                  <!-- Party Name with Safe Highlight Segments -->
                  <h3 class="text-sm sm:text-[15px] font-black text-slate-900 leading-snug break-words">
                    <template v-for="(seg, idx) in getHighlightSegments(party.ledgerName, searchQuery)" :key="idx">
                      <mark v-if="seg.highlight" class="bg-yellow-200 text-slate-950 rounded px-0.5">{{ seg.text }}</mark>
                      <span v-else>{{ seg.text }}</span>
                    </template>
                  </h3>

                  <!-- Meta Row: Line + Category Badge + Tags + Match Reason -->
                  <div class="flex items-center gap-1.5 flex-wrap mt-1">
                    <span
                      class="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider leading-none"
                      :class="getCategoryMeta(party.riskCategory, party.isAdvance).badge"
                    >
                      {{ getCategoryMeta(party.riskCategory, party.isAdvance).shortLabel }}
                    </span>

                    <span
                      v-if="party.creditStatus === 'bad_debt'"
                      class="px-1.5 py-0.5 rounded-md bg-red-100 text-red-900 border border-red-200 text-[9px] font-black uppercase leading-none"
                    >
                      Bad Debt
                    </span>
                    <span
                      v-if="party.settlementStatus === 'settled_unaccounted'"
                      class="px-1.5 py-0.5 rounded-md bg-slate-200 text-slate-800 text-[9px] font-black uppercase leading-none"
                    >
                      Settled
                    </span>
                    <span
                      v-if="party.partyType === 'wholesaler'"
                      class="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[9px] font-bold uppercase leading-none"
                    >
                      Wholesaler
                    </span>

                    <span class="text-[11px] text-slate-500 font-semibold flex items-center gap-1">
                      <i class="fa-solid fa-location-dot text-[9px] text-slate-400"></i>
                      <template v-for="(seg, idx) in getHighlightSegments(party.groupName, searchQuery)" :key="'g'+idx">
                        <mark v-if="seg.highlight" class="bg-yellow-200 text-slate-900 rounded px-0.5">{{ seg.text }}</mark>
                        <span v-else>{{ seg.text }}</span>
                      </template>
                    </span>

                    <!-- Match Reason Chip (only when fuzzy search active) -->
                    <span
                      v-if="searchQuery.trim() && party._matchField && (party._matchIsFuzzy || party._matchField === 'bill' || party._matchField === 'tag')"
                      class="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[9px] font-bold leading-none"
                    >
                      {{ matchFieldLabel(party) }}
                    </span>
                  </div>
                </div>

                <!-- Right Balance & Oldest Age -->
                <div class="text-right flex-shrink-0">
                  <div
                    class="text-base sm:text-lg font-black tracking-tight tabular-nums leading-tight"
                    :class="getCategoryMeta(party.riskCategory, party.isAdvance).text"
                  >
                    {{ formatINR(party.totalOutstanding) }}
                    <span class="text-[10px] font-bold opacity-80">{{ party.isAdvance ? 'Cr' : 'Dr' }}</span>
                  </div>
                  <div class="text-[10px] font-bold text-slate-500 mt-0.5 tabular-nums">
                    <template v-if="party.isAdvance">Credit / Advance</template>
                    <template v-else>
                      {{ party.oldestDays }}d oldest
                      <span v-if="party.lastPaymentDate" class="text-slate-400"> • Paid {{ party.lastPaymentDate }}</span>
                    </template>
                  </div>
                </div>
              </div>

              <!-- Dynamic Color-Coded Aging Strip (Debtor Only) -->
              <template v-if="!party.isAdvance">
                <div class="overflow-x-auto rounded-xl border border-slate-200/80">
                  <table class="w-full text-center border-collapse">
                    <thead>
                      <tr class="divide-x divide-white/25 text-[9px] font-black uppercase tracking-wider">
                        <th
                          v-for="b in getActiveAgingBuckets(party)"
                          :key="b.key"
                          class="py-1 px-2 whitespace-nowrap"
                          :class="b.headerBg"
                        >
                          {{ b.label }}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr class="divide-x divide-slate-200/70 text-xs sm:text-[13px] font-black tabular-nums">
                        <td
                          v-for="b in getActiveAgingBuckets(party)"
                          :key="b.key"
                          class="py-1.5 px-2 whitespace-nowrap"
                          :class="b.valueBg"
                        >
                          {{ formatINR(b.amount) }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <!-- Slim 3-color proportional aging bar -->
                <div class="h-1.5 w-full rounded-full overflow-hidden flex bg-slate-100">
                  <div class="h-full bg-green-600" :style="{ width: `${party.aging.pctGreen}%` }"></div>
                  <div class="h-full bg-orange-600" :style="{ width: `${party.aging.pctOrange}%` }"></div>
                  <div class="h-full bg-red-600" :style="{ width: `${party.aging.pctRed}%` }"></div>
                </div>
              </template>

              <!-- Action Row -->
              <div class="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                <button
                  type="button"
                  @click="openLedgerModal(party)"
                  class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-800 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <i class="fa-solid fa-file-invoice text-slate-600"></i>
                  <span>Ledger</span>
                </button>

                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    @click="sharePartyLedgerPDF(party)"
                    :disabled="busyPartyKey === party.ledgerName + '_pdf'"
                    class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                    title="Share 6-Month Aging & Ledger PDF"
                  >
                    <i
                      class="fa-solid text-xs"
                      :class="busyPartyKey === party.ledgerName + '_pdf' ? 'fa-spinner fa-spin' : 'fa-file-pdf text-red-400'"
                    ></i>
                    <span>PDF</span>
                  </button>

                  <button
                    type="button"
                    @click="sendWhatsAppReminderWithPDF(party)"
                    :disabled="busyPartyKey === party.ledgerName + '_wa'"
                    class="px-3 py-1.5 rounded-xl bg-[#16a34a] hover:bg-[#15803d] active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
                  >
                    <i
                      :class="busyPartyKey === party.ledgerName + '_wa' ? 'fa-solid fa-spinner fa-spin text-xs' : 'fa-brands fa-whatsapp text-sm'"
                    ></i>
                    <span>Share</span>
                  </button>
                </div>
              </div>
            </div>
          </article>

          <!-- Pagination -->
          <div v-if="visibleCount < filteredParties.length" class="text-center pt-3 pb-6">
            <button
              type="button"
              @click="visibleCount += 40"
              class="px-6 py-2.5 rounded-2xl bg-white border border-slate-300 text-slate-900 font-bold text-xs hover:bg-slate-50 shadow-xs cursor-pointer"
            >
              Show More ({{ filteredParties.length - visibleCount }} remaining)
            </button>
          </div>
        </section>

        <!-- ═══ GROUP / LINE VIEW (Properly Sorted + Tap to Drill Down) ═══ -->
        <section v-else class="space-y-2.5">
          <div
            v-for="group in groupedViewData"
            :key="group.groupName"
            @click="drillIntoGroup(group.groupName)"
            class="bg-white rounded-2xl border border-slate-200 hover:border-slate-400 shadow-2xs hover:shadow-md transition-all cursor-pointer overflow-hidden flex"
          >
            <div class="w-1.5 flex-shrink-0" :class="getCategoryMeta(group.dominantCategory).stripe"></div>

            <div class="flex-1 p-3.5 sm:p-4 space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <h3 class="font-black text-slate-900 text-sm sm:text-base flex items-center gap-2 truncate">
                    <i class="fa-solid fa-route text-slate-500 text-xs"></i>
                    <span class="truncate">{{ group.groupName }}</span>
                  </h3>
                  <p class="text-[11px] text-slate-500 font-semibold mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span>{{ group.parties.length }} parties</span>
                    <span v-if="group.criticalCount" class="text-red-700 font-bold">• {{ group.criticalCount }} red</span>
                    <span v-if="group.dueCount" class="text-orange-700 font-bold">• {{ group.dueCount }} due</span>
                    <span v-if="group.currentCount" class="text-green-700 font-bold">• {{ group.currentCount }} ok</span>
                  </p>
                </div>
                <div class="text-right flex-shrink-0">
                  <span class="text-base sm:text-lg font-black text-slate-900 tabular-nums">
                    {{ formatINR(group.totalOutstanding) }}
                  </span>
                  <span class="block text-[10px] font-bold text-slate-400">Tap to view →</span>
                </div>
              </div>

              <!-- 3-Color Category Bar -->
              <div class="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
                <div class="h-full bg-green-600" :style="{ width: `${group.pctGreen}%` }"></div>
                <div class="h-full bg-orange-600" :style="{ width: `${group.pctOrange}%` }"></div>
                <div class="h-full bg-red-600" :style="{ width: `${group.pctRed}%` }"></div>
              </div>

              <!-- 3-Column Green / Dark Orange / Red Totals -->
              <div class="grid grid-cols-3 gap-1.5 text-center text-[10px] sm:text-xs">
                <div class="bg-green-50 border border-green-200 rounded-xl py-1.5 px-2">
                  <span class="text-green-800 font-black uppercase text-[9px] block">0–30d Current</span>
                  <span class="font-black text-green-950 tabular-nums">{{ formatCompactINR(group.greenAmount) }}</span>
                </div>
                <div class="bg-orange-50 border border-orange-200 rounded-xl py-1.5 px-2">
                  <span class="text-orange-800 font-black uppercase text-[9px] block">31–90d Due</span>
                  <span class="font-black text-orange-950 tabular-nums">{{ formatCompactINR(group.orangeAmount) }}</span>
                </div>
                <div class="bg-red-50 border border-red-200 rounded-xl py-1.5 px-2">
                  <span class="text-red-800 font-black uppercase text-[9px] block">90+d Critical</span>
                  <span class="font-black text-red-950 tabular-nums">{{ formatCompactINR(group.redAmount) }}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </template>
    </main>

    <!-- ═══ IN-PLACE LEDGER DETAIL MODAL (Instant, Keeps Search & Scroll!) ═══ -->
    <LedgerDetailModal
      v-if="selectedLedgerForModal"
      :ledger="selectedLedgerForModal"
      @close="selectedLedgerForModal = null"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAnalyzerData } from '../composables/useAnalyzerData';
import { generateLedgerPDF } from '../utils/pdfLedgerGenerator';
import { getHighlightSegments } from '../utils/fuzzySearch';
import VersionBadge from '../components/VersionBadge.vue';
import LedgerDetailModal from '../components/LedgerDetailModal.vue';
import { toast } from 'vue3-toastify';
import { Share } from '@capacitor/share';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';

const router = useRouter();
const {
  loading,
  isSyncing,
  error,
  lastLedgerSync,
  dataSource,
  loadLedgerData,
  viewMode,
  searchQuery,
  selectedGroups,
  activeAgingFilter,
  sortBy,
  currentList,
  groupList,
  summaryStats,
  filteredParties,
  groupedViewData,
  formatINR,
  formatCompactINR,
  getCategoryMeta,
  getWhatsAppFollowupText,
  getActiveAgingBuckets
} = useAnalyzerData();

const showSortDropdown = ref(false);
const showLineDrawer = ref(false);
const visibleCount = ref(40);
const selectedLedgerForModal = ref(null);
const busyPartyKey = ref(null);

// Reset pagination whenever filter/search changes
watch([searchQuery, activeAgingFilter, selectedGroups, sortBy], () => {
  visibleCount.value = 40;
});

const visibleParties = computed(() => filteredParties.value.slice(0, visibleCount.value));

const filteredTotalAmount = computed(() =>
  filteredParties.value.reduce((sum, p) => sum + (p.totalOutstanding || 0), 0)
);

const fuzzyMatchCount = computed(() =>
  filteredParties.value.filter((p) => p._matchIsFuzzy).length
);

const sortOptions = [
  { key: 'overdue_desc', label: 'Most Critical (Red first)', icon: 'fa-triangle-exclamation' },
  { key: 'oldest_desc', label: 'Oldest Pending Bill', icon: 'fa-clock-rotate-left' },
  { key: 'balance_desc', label: 'Highest Balance First', icon: 'fa-arrow-down-wide-short' },
  { key: 'balance_asc', label: 'Lowest Balance First', icon: 'fa-arrow-up-short-wide' },
  { key: 'name_asc', label: 'Party Name (A → Z)', icon: 'fa-arrow-down-a-z' },
  { key: 'name_desc', label: 'Party Name (Z → A)', icon: 'fa-arrow-up-z-a' }
];

const activeSortLabel = computed(() => {
  const found = sortOptions.find((s) => s.key === sortBy.value);
  return found ? found.label.split(' (')[0] : 'Sort';
});

// ─── Data Freshness Pill ────────────────────────────────────────────────
const formatRelativeAge = (dateVal) => {
  if (!dateVal) return '';
  const diffMin = Math.floor((Date.now() - dateVal.getTime()) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
};

const freshnessLabel = computed(() => {
  if (isSyncing.value) return 'Syncing live…';
  const age = lastLedgerSync.value ? formatRelativeAge(lastLedgerSync.value) : '';
  if (dataSource.value === 'live') return age ? `Live • Tally ${age}` : 'Live';
  if (dataSource.value === 'cache') return age ? `Cached • ${age}` : 'Cached';
  if (dataSource.value === 'bundled') return 'Offline snapshot';
  return 'Ready';
});

const freshnessPillClass = computed(() => {
  if (isSyncing.value) return 'bg-orange-100 text-orange-800';
  if (dataSource.value === 'live') return 'bg-green-100 text-green-800';
  if (dataSource.value === 'cache') return 'bg-orange-100 text-orange-900';
  return 'bg-red-100 text-red-800';
});

const freshnessDotClass = computed(() => {
  if (isSyncing.value) return 'bg-orange-600 animate-pulse';
  if (dataSource.value === 'live') return 'bg-green-600';
  if (dataSource.value === 'cache') return 'bg-orange-600';
  return 'bg-red-600';
});

// ─── Navigation & Filters ───────────────────────────────────────────────
const handleBack = () => router.push('/');

const closePopovers = () => {
  showSortDropdown.value = false;
};

const toggleFilter = (key) => {
  activeAgingFilter.value = activeAgingFilter.value === key ? 'all' : key;
};

const toggleGroupFilter = (groupName) => {
  const idx = selectedGroups.value.indexOf(groupName);
  if (idx >= 0) {
    selectedGroups.value = selectedGroups.value.filter((g) => g !== groupName);
  } else {
    selectedGroups.value = [...selectedGroups.value, groupName];
  }
};

const drillIntoGroup = (groupName) => {
  selectedGroups.value = [groupName];
  viewMode.value = 'Party View';
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

const resetAllFilters = () => {
  searchQuery.value = '';
  activeAgingFilter.value = 'all';
  selectedGroups.value = [];
};

const matchFieldLabel = (party) => {
  if (party._matchField === 'bill') return 'Bill # Match';
  if (party._matchField === 'tag') return 'Tag Match';
  if (party._matchType === 'phonetic') return 'Phonetic Match';
  if (party._matchType === 'acronym') return 'Initials Match';
  if (party._matchType === 'alias') return 'Alias Match';
  if (party._matchType === 'fuzzy') return 'Close Spelling';
  return 'Line Match';
};

// ─── In-Place Ledger Modal ──────────────────────────────────────────────
const openLedgerModal = (party) => {
  if (!party) return;
  const raw = party.rawLedger || party;
  selectedLedgerForModal.value = {
    ...raw,
    ledgerName: party.ledgerName,
    groupName: party.groupName || raw.groupName,
    creditStatus: party.creditStatus,
    settlementStatus: party.settlementStatus,
    partyType: party.partyType
  };
};

// ─── Build Clean Ledger Payload for PDF ─────────────────────────────────
const buildLedgerPayload = (party) => {
  const raw = party.rawLedger || party;
  return {
    ledgerName: party.ledgerName,
    groupName: party.groupName || raw.groupName,
    openingBalance: Number(raw.openingBalance || 0),
    closingBalance: party.closingBalance !== undefined ? party.closingBalance : Number(raw.closingBalance || 0),
    creditStatus: party.creditStatus,
    settlementStatus: party.settlementStatus,
    partyType: party.partyType,
    entries: raw.entries || party.entries || []
  };
};

// Share Helper (Android Capacitor vs Web)
const exportAndSharePDF = async (party, captionText = null) => {
  const ledgerPayload = buildLedgerPayload(party);
  const safeName = party.ledgerName.replace(/[^a-zA-Z0-9]/g, '_');

  if (Capacitor.isNativePlatform() || Capacitor.getPlatform() === 'android') {
    const pdfDataUri = generateLedgerPDF(ledgerPayload, {
      monthsLimit: 6,
      returnBase64: true
    });
    const base64Data = pdfDataUri.includes(',') ? pdfDataUri.split(',')[1] : pdfDataUri;
    const fileName = `Statement_${safeName}_${Date.now()}.pdf`;

    const savedFile = await Filesystem.writeFile({
      path: fileName,
      data: base64Data,
      directory: Directory.Cache
    });

    const sharePayload = {
      title: `Statement - ${party.ledgerName}`,
      files: [savedFile.uri]
    };
    if (captionText) sharePayload.text = captionText;

    await Share.share(sharePayload);
    return true;
  }

  generateLedgerPDF(ledgerPayload, { monthsLimit: 6 });
  return false;
};

const isShareCancelled = (err) => {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('cancel') || msg.includes('abort') || msg.includes('dismiss');
};

const sharePartyLedgerPDF = async (party) => {
  if (!party) return;
  busyPartyKey.value = party.ledgerName + '_pdf';
  try {
    const native = await exportAndSharePDF(party);
    toast.success(native ? 'Statement PDF shared!' : 'Statement PDF downloaded!', { autoClose: 2200 });
  } catch (err) {
    if (!isShareCancelled(err)) {
      console.error('PDF export error:', err);
      toast.error('Failed to generate PDF statement.');
    }
  } finally {
    busyPartyKey.value = null;
  }
};

const sendWhatsAppReminderWithPDF = async (party) => {
  if (!party) return;
  busyPartyKey.value = party.ledgerName + '_wa';
  const text = getWhatsAppFollowupText(party);

  // Copy crisp aging summary to clipboard as backup
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
  } catch {}

  try {
    const native = await exportAndSharePDF(party, text);
    if (native) {
      toast.success('PDF & summary ready to share!', { autoClose: 2500 });
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
      toast.success('PDF downloaded & WhatsApp opened!', { autoClose: 2500 });
    }
  } catch (err) {
    if (!isShareCancelled(err)) {
      console.error('WhatsApp share error:', err);
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
      toast.info('Summary copied to clipboard.', { autoClose: 2200 });
    }
  } finally {
    busyPartyKey.value = null;
  }
};

// ─── Refresh & Instant Mount ────────────────────────────────────────────
const handleRefresh = async () => {
  try {
    const res = await loadLedgerData(true);
    if (res?.source === 'live') {
      toast.success(res.updated ? 'Updated with latest live data!' : 'Already up to date!', { autoClose: 2000 });
    } else if (res?.offline) {
      toast.warning('Offline — showing cached data.', { autoClose: 2500 });
    }
  } catch {
    toast.error('Failed to refresh ledger data');
  }
};

onMounted(() => {
  // Stale-while-revalidate: shows cache immediately, fetches live GitHub API in background!
  loadLedgerData(false);
});
</script>

<style scoped>
.hide-scrollbar::-webkit-scrollbar {
  display: none;
}
.hide-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}

.fade-pop-enter-active,
.fade-pop-leave-active {
  transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.fade-pop-enter-from,
.fade-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.97);
}
</style>
