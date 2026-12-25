import {openOrCreateSourceAssignment, sourceAssignmentPayload} from './openSourceAssignment';

test('finding-linked assignment stays on the AI-control view', async () => {
  const createAiTask = jest.fn().mockResolvedValue({id: 44, findingId: 17, systemGenerated: true});
  const navigateTo = jest.fn();
  const setAssignmentLink = jest.fn();
  const onOpened = jest.fn();
  const task = await openOrCreateSourceAssignment({
    createAiTask,
    navigateTo,
    setAssignmentLink,
    user: {id: 3},
    companyId: 2,
    stayOnPage: true,
    onOpened,
    payload: sourceAssignmentPayload({
      projectName: 'Лицей',
      title: 'Проверить крепление',
      sourceType: 'finding',
      sourceId: 17,
      findingId: 17,
    }),
  });
  expect(task.id).toBe(44);
  expect(onOpened).toHaveBeenCalledWith(task);
  expect(navigateTo).not.toHaveBeenCalled();
  expect(setAssignmentLink).not.toHaveBeenCalled();
});

test('ordinary source assignment still opens the assignments page', async () => {
  const createAiTask = jest.fn().mockResolvedValue({id: 8, systemGenerated: false});
  const navigateTo = jest.fn();
  const setAssignmentLink = jest.fn();
  await openOrCreateSourceAssignment({
    createAiTask,
    navigateTo,
    setAssignmentLink,
    user: {id: 3},
    companyId: 2,
    payload: sourceAssignmentPayload({
      projectName: 'Лицей',
      title: 'Предписание',
      sourceType: 'prescription',
      sourceId: 15,
      prescriptionId: 15,
    }),
  });
  expect(setAssignmentLink).toHaveBeenCalledWith({id: 8, companyId: 2, userId: 3});
  expect(navigateTo).toHaveBeenCalledWith('assignments', expect.objectContaining({taskId: 8}));
});
