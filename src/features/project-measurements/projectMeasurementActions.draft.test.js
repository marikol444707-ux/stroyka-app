import {createProjectMeasurementActions} from './projectMeasurementActions';

const fetchOriginal = global.fetch;
afterEach(() => { global.fetch = fetchOriginal; jest.restoreAllMocks(); });
test.each([['fallback',2,'без ИИ'],['fallback',0,'Старые черновики сохранены'],['ai',2,null]])(
  'разбор %s, создано %i', async (source, created, warning) => {
    const message = jest.spyOn(window, 'alert').mockImplementation(() => {});
    const refreshData = jest.fn();
    const setMeasurementDraftLoadingId = jest.fn();
    global.fetch = jest.fn(async () => ({ok:true,json:async () => ({source,created})}));
    const {generateRoomDrafts} = createProjectMeasurementActions({API:'',refreshData,setMeasurementDraftLoadingId});
    await generateRoomDrafts({id:42});
    expect(message.mock.calls).toEqual(warning ? [[expect.stringContaining(warning)]] : []);
    expect(refreshData).toHaveBeenCalledTimes(1);
    expect(setMeasurementDraftLoadingId).toHaveBeenLastCalledWith(null);
  });
