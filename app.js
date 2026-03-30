(function initApp(global) {
  const STORAGE_KEY = "englishTrainerProgressV1";
  const LESSON_SIZE = 10;
  const data = global.ENGLISH_TRAINER_DATA;

  const elements = {
    lessonSelect: document.getElementById("lessonSelect"),
    startLessonButton: document.getElementById("startLessonButton"),
    resetProgressButton: document.getElementById("resetProgressButton"),
    lessonProgressBadge: document.getElementById("lessonProgressBadge"),
    lessonProgressBar: document.getElementById("lessonProgressBar"),
    lessonSummary: document.getElementById("lessonSummary"),
    quickStats: document.getElementById("quickStats"),
    weakAreas: document.getElementById("weakAreas"),
    taskLessonTitle: document.getElementById("taskLessonTitle"),
    modeBadge: document.getElementById("modeBadge"),
    emptyState: document.getElementById("emptyState"),
    taskArea: document.getElementById("taskArea"),
    russianSentence: document.getElementById("russianSentence"),
    builtSentence: document.getElementById("builtSentence"),
    stepCounter: document.getElementById("stepCounter"),
    feedback: document.getElementById("feedback"),
    optionsGrid: document.getElementById("optionsGrid"),
    nextTaskButton: document.getElementById("nextTaskButton"),
    lessonCompleteCard: document.getElementById("lessonCompleteCard"),
    lessonCompleteBadge: document.getElementById("lessonCompleteBadge"),
    lessonResultStats: document.getElementById("lessonResultStats"),
    lessonResultWeaknesses: document.getElementById("lessonResultWeaknesses"),
    errorStats: document.getElementById("errorStats"),
    wordStats: document.getElementById("wordStats"),
    attemptHistory: document.getElementById("attemptHistory")
  };

  const state = {
    progress: loadProgress(),
    currentLesson: null,
    currentTaskIndex: 0,
    selectedLessonId: null
  };

  function createEmptyProgress() {
    return {
      selectedLessonId: data.lessons[0].id,
      totalAnswers: 0,
      correctAnswers: 0,
      wrongAnswers: 0,
      lessonHistory: [],
      topicStats: {},
      wordStats: {},
      errorStats: {
        vocabulary: { correct: 0, wrong: 0 },
        pronouns: { correct: 0, wrong: 0 },
        tense: { correct: 0, wrong: 0 },
        word_order: { correct: 0, wrong: 0 },
        grammar: { correct: 0, wrong: 0 },
        verb_forms: { correct: 0, wrong: 0 }
      },
      recentAttempts: [],
      currentLessonSnapshot: null
    };
  }

  function loadProgress() {
    const raw = global.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createEmptyProgress();
    }

    try {
      const parsed = JSON.parse(raw);
      return {
        ...createEmptyProgress(),
        ...parsed,
        errorStats: {
          ...createEmptyProgress().errorStats,
          ...(parsed.errorStats || {})
        }
      };
    } catch (error) {
      return createEmptyProgress();
    }
  }

  function saveProgress() {
    global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
  }

  function sampleWithoutReplacement(items, count) {
    const pool = items.slice();
    const picked = [];
    while (pool.length && picked.length < count) {
      const index = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(index, 1)[0]);
    }
    return picked;
  }

  function shuffle(items) {
    const copy = items.slice();
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [copy[index], copy[randomIndex]] = [copy[randomIndex], copy[index]];
    }
    return copy;
  }

  function getLessonById(lessonId) {
    return data.lessons.find((lesson) => lesson.id === lessonId) || data.lessons[0];
  }

  function getWeakTags() {
    return Object.entries(state.progress.topicStats)
      .map(([tag, stats]) => {
        const attempts = stats.correct + stats.wrong;
        const score = attempts ? stats.wrong / attempts : 0;
        return { tag, score, attempts };
      })
      .filter((item) => item.attempts >= 2 && item.score > 0)
      .sort((left, right) => right.score - left.score)
      .slice(0, 4);
  }

  function buildOrderSteps(sentence) {
    return sentence.tokens.map((token, index) => {
      const remainingTokens = sentence.tokens.filter((_, tokenIndex) => tokenIndex >= index && tokenIndex !== index);
      const distractors = sentence.tokens
        .filter((otherToken, tokenIndex) => tokenIndex < index || tokenIndex > index + 2)
        .concat(["do", "will", "not", "always"]);
      const options = shuffle([token].concat(remainingTokens.slice(0, 2)).concat(distractors)).filter((item, optionIndex, list) => list.indexOf(item) === optionIndex).slice(0, 4);
      return {
        correct: token,
        options,
        errorType: "word_order"
      };
    });
  }

  function buildMixedSteps(sentence) {
    if (sentence.tags.includes("word_order") || Math.random() > 0.55) {
      return buildOrderSteps(sentence);
    }

    return sentence.steps.map((step, index) => {
      if (index % 2 === 0 || sentence.tokens.length < 4) {
        return step;
      }

      const orderCandidates = sentence.tokens.filter((token) => token !== step.correct).slice(0, 3);
      return {
        correct: step.correct,
        options: shuffle([step.correct].concat(orderCandidates)).slice(0, 4),
        errorType: step.errorType === "word_order" ? "word_order" : step.errorType
      };
    });
  }

  function materializeTask(sentence, mode) {
    const effectiveMode = mode === "adaptive_mixed" ? "mixed" : mode;
    const steps = effectiveMode === "word_order"
      ? buildOrderSteps(sentence)
      : effectiveMode === "mixed"
        ? buildMixedSteps(sentence)
        : sentence.steps.map((step) => ({ ...step, options: shuffle(step.options) }));

    return {
      id: sentence.id,
      sentence,
      mode: effectiveMode,
      ru: sentence.ru,
      steps: steps.map((step) => ({
        ...step,
        options: shuffle(step.options)
      })),
      builtTokens: [],
      currentStepIndex: 0,
      mistakes: 0,
      answered: false
    };
  }

  function pickLessonSentences(lesson) {
    let pool = lesson.tags.length
      ? data.sentences.filter((sentence) => lesson.tags.every((tag) => sentence.tags.includes(tag)))
      : data.sentences.slice();

    if (lesson.mode === "adaptive_mixed") {
      const weakTags = getWeakTags().map((item) => item.tag);
      const weightedPool = [];
      pool.forEach((sentence) => {
        weightedPool.push(sentence);
        if (sentence.tags.some((tag) => weakTags.includes(tag))) {
          weightedPool.push(sentence, sentence);
        }
      });
      pool = weightedPool.length ? weightedPool : pool;
    }

    let picked = sampleWithoutReplacement(pool, LESSON_SIZE);
    if (picked.length < LESSON_SIZE) {
      const fallback = data.sentences.filter((sentence) => !picked.some((item) => item.id === sentence.id));
      picked = picked.concat(sampleWithoutReplacement(fallback, LESSON_SIZE - picked.length));
    }
    return picked.slice(0, LESSON_SIZE);
  }

  function startLesson(lessonId) {
    const lesson = getLessonById(lessonId);
    const tasks = pickLessonSentences(lesson).map((sentence) => materializeTask(sentence, lesson.mode));
    state.currentLesson = {
      lessonId: lesson.id,
      title: lesson.title,
      mode: lesson.mode,
      description: lesson.description,
      tasks,
      completedTasks: 0,
      correctSelections: 0,
      wrongSelections: 0,
      finished: false
    };
    state.currentTaskIndex = 0;
    state.selectedLessonId = lesson.id;
    state.progress.selectedLessonId = lesson.id;
    state.progress.currentLessonSnapshot = {
      lessonId: lesson.id,
      title: lesson.title,
      startedAt: new Date().toISOString()
    };
    saveProgress();
    render();
  }

  function getCurrentTask() {
    if (!state.currentLesson) {
      return null;
    }
    return state.currentLesson.tasks[state.currentTaskIndex] || null;
  }

  function ensureTagStat(tag) {
    if (!state.progress.topicStats[tag]) {
      state.progress.topicStats[tag] = { correct: 0, wrong: 0 };
    }
    return state.progress.topicStats[tag];
  }

  function ensureWordStat(word) {
    if (!state.progress.wordStats[word]) {
      state.progress.wordStats[word] = { correct: 0, wrong: 0, confusedWith: {} };
    }
    return state.progress.wordStats[word];
  }

  function pushAttempt(record) {
    state.progress.recentAttempts.unshift(record);
    state.progress.recentAttempts = state.progress.recentAttempts.slice(0, 20);
  }

  function recordSelection(step, wasCorrect, chosenWord, sentence) {
    state.progress.totalAnswers += 1;
    if (wasCorrect) {
      state.progress.correctAnswers += 1;
      state.currentLesson.correctSelections += 1;
    } else {
      state.progress.wrongAnswers += 1;
      state.currentLesson.wrongSelections += 1;
    }

    const errorStat = state.progress.errorStats[step.errorType] || (state.progress.errorStats[step.errorType] = { correct: 0, wrong: 0 });
    errorStat[wasCorrect ? "correct" : "wrong"] += 1;

    sentence.tags.forEach((tag) => {
      const stats = ensureTagStat(tag);
      stats[wasCorrect ? "correct" : "wrong"] += 1;
    });

    const wordStats = ensureWordStat(step.correct);
    wordStats[wasCorrect ? "correct" : "wrong"] += 1;
    if (!wasCorrect) {
      wordStats.confusedWith[chosenWord] = (wordStats.confusedWith[chosenWord] || 0) + 1;
    }

    pushAttempt({
      timestamp: new Date().toISOString(),
      ru: sentence.ru,
      expected: step.correct,
      chosen: chosenWord,
      correct: wasCorrect,
      errorType: step.errorType
    });
  }

  function finalizeLesson() {
    if (!state.currentLesson) {
      return;
    }

    const lesson = state.currentLesson;
    lesson.finished = true;
    state.progress.lessonHistory.unshift({
      lessonId: lesson.lessonId,
      title: lesson.title,
      completedAt: new Date().toISOString(),
      correctSelections: lesson.correctSelections,
      wrongSelections: lesson.wrongSelections
    });
    state.progress.lessonHistory = state.progress.lessonHistory.slice(0, 12);
    state.progress.currentLessonSnapshot = null;
    saveProgress();
  }

  function moveToNextTask() {
    if (!state.currentLesson) {
      return;
    }

    state.currentTaskIndex += 1;
    if (state.currentTaskIndex >= state.currentLesson.tasks.length) {
      finalizeLesson();
    }
    render();
  }

  function handleOptionClick(option, button) {
    const task = getCurrentTask();
    if (!task || task.answered) {
      return;
    }

    const step = task.steps[task.currentStepIndex];
    const isCorrect = option === step.correct;

    recordSelection(step, isCorrect, option, task.sentence);

    if (isCorrect) {
      task.builtTokens.push(option);
      task.currentStepIndex += 1;
      button.classList.add("correct");
      elements.feedback.textContent = `Верно: ${option}`;
      elements.feedback.className = "feedback correct";

      if (task.currentStepIndex >= task.steps.length) {
        task.answered = true;
        state.currentLesson.completedTasks += 1;
        elements.feedback.textContent = `Предложение собрано: ${task.sentence.en}`;
        elements.nextTaskButton.classList.remove("hidden");
      }
    } else {
      task.mistakes += 1;
      button.classList.add("wrong");
      elements.feedback.textContent = `Неверно. Попробуйте еще раз. Правильная категория: ${labelForError(step.errorType)}.`;
      elements.feedback.className = "feedback error";
    }

    saveProgress();
    renderTask();
    renderSidebar();
    renderAnalytics();
  }

  function labelForMode(mode) {
    return data.catalog.modes[mode] || mode;
  }

  function labelForError(errorType) {
    return data.catalog.errorTypes[errorType] || errorType;
  }

  function renderLessonOptions() {
    elements.lessonSelect.innerHTML = "";
    data.lessons.forEach((lesson) => {
      const option = document.createElement("option");
      option.value = lesson.id;
      option.textContent = `${lesson.title} · ${lesson.description}`;
      if (lesson.id === state.progress.selectedLessonId) {
        option.selected = true;
      }
      elements.lessonSelect.appendChild(option);
    });
  }

  function renderSidebar() {
    const lesson = state.currentLesson;
    const completed = lesson ? lesson.completedTasks : 0;
    const total = lesson ? lesson.tasks.length : LESSON_SIZE;
    const percent = total ? Math.round((completed / total) * 100) : 0;

    elements.lessonProgressBadge.textContent = `${completed}/${total}`;
    elements.lessonProgressBar.style.width = `${percent}%`;
    elements.lessonSummary.textContent = lesson
      ? `${lesson.title}: ${lesson.description}`
      : "Выберите урок, чтобы начать тренировку.";

    const answered = state.progress.totalAnswers;
    const accuracy = answered ? Math.round((state.progress.correctAnswers / answered) * 100) : 0;
    elements.quickStats.innerHTML = "";
    [
      { label: "Всего ответов", value: state.progress.totalAnswers },
      { label: "Точность", value: `${accuracy}%` },
      { label: "Ошибок", value: state.progress.wrongAnswers },
      { label: "База примеров", value: data.sentences.length }
    ].forEach((item) => {
      const card = document.createElement("div");
      card.className = "stat-chip";
      card.innerHTML = `<strong>${item.value}</strong><p>${item.label}</p>`;
      elements.quickStats.appendChild(card);
    });

    const weakTags = getWeakTags();
    elements.weakAreas.innerHTML = "";
    if (!weakTags.length) {
      const chip = document.createElement("div");
      chip.className = "tag-chip";
      chip.textContent = "Пока недостаточно данных";
      elements.weakAreas.appendChild(chip);
    } else {
      weakTags.forEach((item) => {
        const chip = document.createElement("div");
        chip.className = "tag-chip";
        chip.textContent = `${item.tag} · ${Math.round(item.score * 100)}% ошибок`;
        elements.weakAreas.appendChild(chip);
      });
    }
  }

  function renderTask() {
    const task = getCurrentTask();
    const lesson = state.currentLesson;
    const isLessonFinished = Boolean(lesson && lesson.finished);

    if (!lesson) {
      elements.emptyState.classList.remove("hidden");
      elements.taskArea.classList.add("hidden");
      elements.lessonCompleteCard.classList.add("hidden");
      elements.taskLessonTitle.textContent = "Урок не начат";
      elements.modeBadge.textContent = "-";
      return;
    }

    elements.taskLessonTitle.textContent = lesson.title;
    elements.modeBadge.textContent = labelForMode(lesson.mode);

    if (isLessonFinished) {
      elements.emptyState.classList.add("hidden");
      elements.taskArea.classList.add("hidden");
      renderLessonComplete();
      return;
    }

    elements.lessonCompleteCard.classList.add("hidden");
    elements.emptyState.classList.add("hidden");
    elements.taskArea.classList.remove("hidden");
    elements.russianSentence.textContent = task.ru;
    elements.stepCounter.textContent = `Шаг ${Math.min(task.currentStepIndex + 1, task.steps.length)} из ${task.steps.length}`;
    elements.builtSentence.innerHTML = "";

    task.builtTokens.forEach((token) => {
      const tokenNode = document.createElement("span");
      tokenNode.className = "built-token correct";
      tokenNode.textContent = token;
      elements.builtSentence.appendChild(tokenNode);
    });

    if (!task.builtTokens.length) {
      const placeholder = document.createElement("span");
      placeholder.className = "muted";
      placeholder.textContent = "Пока пусто";
      elements.builtSentence.appendChild(placeholder);
    }

    elements.optionsGrid.innerHTML = "";
    elements.nextTaskButton.classList.toggle("hidden", !task.answered);

    if (!task.answered) {
      const step = task.steps[task.currentStepIndex];
      step.options.forEach((option) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "option-button";
        button.textContent = option;
        button.addEventListener("click", () => handleOptionClick(option, button));
        elements.optionsGrid.appendChild(button);
      });
    }
  }

  function renderLessonComplete() {
    elements.lessonCompleteCard.classList.remove("hidden");
    const lesson = state.currentLesson;
    const totalSelections = lesson.correctSelections + lesson.wrongSelections;
    const accuracy = totalSelections ? Math.round((lesson.correctSelections / totalSelections) * 100) : 0;

    elements.lessonCompleteBadge.textContent = `${accuracy}% точности`;
    elements.lessonResultStats.innerHTML = "";
    [
      { label: "Заданий", value: lesson.tasks.length },
      { label: "Верных выборов", value: lesson.correctSelections },
      { label: "Ошибок", value: lesson.wrongSelections },
      { label: "Режим", value: labelForMode(lesson.mode) }
    ].forEach((item) => {
      const tile = document.createElement("div");
      tile.className = "result-tile";
      tile.innerHTML = `<strong>${item.value}</strong><p>${item.label}</p>`;
      elements.lessonResultStats.appendChild(tile);
    });

    elements.lessonResultWeaknesses.innerHTML = "";
    const weaknessMap = {};
    lesson.tasks.forEach((task) => {
      if (task.mistakes > 0) {
        task.sentence.tags.forEach((tag) => {
          weaknessMap[tag] = (weaknessMap[tag] || 0) + task.mistakes;
        });
      }
    });

    const weaknessEntries = Object.entries(weaknessMap).sort((left, right) => right[1] - left[1]).slice(0, 5);
    if (!weaknessEntries.length) {
      const chip = document.createElement("div");
      chip.className = "tag-chip";
      chip.textContent = "Серьезных провалов в уроке не было";
      elements.lessonResultWeaknesses.appendChild(chip);
    } else {
      weaknessEntries.forEach(([tag, count]) => {
        const chip = document.createElement("div");
        chip.className = "tag-chip";
        chip.textContent = `${tag} · ${count} ошибок`;
        elements.lessonResultWeaknesses.appendChild(chip);
      });
    }
  }

  function renderAnalytics() {
    elements.errorStats.innerHTML = "";
    Object.entries(state.progress.errorStats)
      .sort((left, right) => right[1].wrong - left[1].wrong)
      .forEach(([errorType, stats]) => {
        const item = document.createElement("div");
        item.className = "stat-chip";
        item.innerHTML = `<strong>${stats.wrong}</strong><p>${labelForError(errorType)} · ${stats.correct} верно</p>`;
        elements.errorStats.appendChild(item);
      });

    elements.wordStats.innerHTML = "";
    const hardWords = Object.entries(state.progress.wordStats)
      .map(([word, stats]) => ({
        word,
        wrong: stats.wrong,
        correct: stats.correct,
        topConfusion: Object.entries(stats.confusedWith).sort((left, right) => right[1] - left[1])[0]
      }))
      .filter((item) => item.wrong > 0)
      .sort((left, right) => right.wrong - left.wrong)
      .slice(0, 8);

    if (!hardWords.length) {
      const item = document.createElement("div");
      item.className = "stat-chip";
      item.innerHTML = "<strong>0</strong><p>Проблемные слова появятся после первых ошибок</p>";
      elements.wordStats.appendChild(item);
    } else {
      hardWords.forEach((entry) => {
        const confusion = entry.topConfusion ? `путает с ${entry.topConfusion[0]}` : "без повторяющихся путаниц";
        const item = document.createElement("div");
        item.className = "stat-chip";
        item.innerHTML = `<strong>${entry.word}</strong><p>${entry.wrong} ошибок, ${entry.correct} верно · ${confusion}</p>`;
        elements.wordStats.appendChild(item);
      });
    }

    elements.attemptHistory.innerHTML = "";
    if (!state.progress.recentAttempts.length) {
      const item = document.createElement("div");
      item.className = "history-item";
      item.innerHTML = "<p>История появится после первых ответов.</p>";
      elements.attemptHistory.appendChild(item);
      return;
    }

    state.progress.recentAttempts.slice(0, 8).forEach((attempt) => {
      const item = document.createElement("div");
      item.className = "history-item";
      item.innerHTML = `<strong>${attempt.correct ? "Верно" : "Ошибка"}</strong><p>${attempt.ru}</p><p>${attempt.chosen} → ${attempt.expected} · ${labelForError(attempt.errorType)}</p>`;
      elements.attemptHistory.appendChild(item);
    });
  }

  function render() {
    renderLessonOptions();
    renderSidebar();
    renderTask();
    renderAnalytics();
  }

  function resetProgress() {
    state.progress = createEmptyProgress();
    state.currentLesson = null;
    state.currentTaskIndex = 0;
    saveProgress();
    render();
  }

  elements.lessonSelect.addEventListener("change", (event) => {
    state.progress.selectedLessonId = event.target.value;
    saveProgress();
  });

  elements.startLessonButton.addEventListener("click", () => {
    startLesson(elements.lessonSelect.value);
  });

  elements.nextTaskButton.addEventListener("click", () => {
    moveToNextTask();
  });

  elements.resetProgressButton.addEventListener("click", () => {
    resetProgress();
  });

  render();
})(window);
